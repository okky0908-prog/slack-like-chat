package com.okimoto.chat.post.service;

import com.okimoto.chat.activity.repository.ActivityRepository;
import com.okimoto.chat.activity.service.ActivityNotifier;
import com.okimoto.chat.attachment.calc.AttachmentRules;
import com.okimoto.chat.common.calc.FieldError;
import com.okimoto.chat.common.service.ApiException;
import com.okimoto.chat.post.calc.Mention;
import com.okimoto.chat.post.calc.Post;
import com.okimoto.chat.post.calc.PostRange;
import com.okimoto.chat.post.calc.PostRules;
import com.okimoto.chat.post.calc.Reaction;
import com.okimoto.chat.post.repository.PostRepository;
import com.okimoto.chat.post.repository.PostRepository.Change;
import com.okimoto.chat.post.repository.PostRepository.Changes;
import com.okimoto.chat.post.repository.PostRepository.Creation;
import com.okimoto.chat.post.repository.PostRepository.Outcome;
import com.okimoto.chat.post.repository.PostRepository.Page;
import com.okimoto.chat.post.repository.PostRepository.ThreadPage;
import com.okimoto.chat.profile.calc.UserSummary;
import com.okimoto.chat.profile.service.ProfileService;
import com.okimoto.chat.read.repository.ReadCountRepository;
import com.okimoto.chat.read.repository.ReadRepository;
import com.okimoto.chat.read.repository.ReadRepository.Position;
import com.okimoto.chat.realtime.redis.EventPublisher;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Stream;
import org.jspecify.annotations.Nullable;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

/** 投稿・編集・削除・リアクションと、投稿とスレッドの一覧（docs/api.md 2.4、docs/features.md F-30・F-32・F-33・F-36・F-39・F-41） */
@Service
public class PostService {

  /** 一度に返す投稿の数（docs/features.md F-39） */
  private static final int PAGE_SIZE = 50;

  /** 差分で返す投稿の数の上限（docs/api.md 2.4）。超えたら、画面は最新を取り直す */
  private static final int MAX_CHANGES = 200;

  /** 差分と一緒に返す、既読の数の対象（自分の新しい投稿） */
  private static final int MAX_READ_COUNTS = 100;

  private final PostRepository posts;
  private final ProfileService profiles;
  private final EventPublisher events;
  private final ReadRepository reads;
  private final ActivityRepository activity;
  private final ReadCountRepository readCounts;
  private final ActivityNotifier notifier;

  public PostService(
      PostRepository posts,
      ProfileService profiles,
      EventPublisher events,
      ReadRepository reads,
      ActivityRepository activity,
      ActivityNotifier notifier,
      ReadCountRepository readCounts) {
    this.readCounts = readCounts;
    this.posts = posts;
    this.activity = activity;
    this.notifier = notifier;
    this.reads = reads;
    this.profiles = profiles;
    this.events = events;
  }

  /**
   * 投稿の結果
   *
   * @param isNew 今回作ったか。送り直しで、先にできた投稿を返すときは false
   * @param root 返信なら、返信の数の変わった元の投稿
   * @param users 投稿に出てくる人（ID ごと）
   */
  public record Created(
      boolean isNew, Post post, @Nullable Post root, Map<Long, UserSummary> users) {}

  /**
   * 本体に投稿するか、スレッドに返信し、確定したあとに参加者へ知らせる。同じ {@code clientPostId}
   * の投稿が先にできていれば、それを返して、もう一度は知らせない（AC-F30-4）
   *
   * @param parentId 返信なら、元の投稿
   * @param attachmentIds 確かめ終えた添付。付ける順
   * @throws ApiException 入力が決まりの外（400）。会話や元の投稿がない・見られない（404）。{@code clientPostId} を別の場所で使っている（409
   *     {@code CONFLICT}）。DM の相手がいない（409 {@code DM_PARTNER_LEFT}）。元の投稿が消えている（409 {@code
   *     THREAD_ROOT_DELETED}）
   */
  public Created create(
      long conversationId,
      long userId,
      @Nullable UUID clientPostId,
      @Nullable Long parentId,
      @Nullable String body,
      @Nullable List<@Nullable Long> attachmentIds) {
    List<Long> files = attachmentIds == null ? List.of() : attachmentIds;
    List<FieldError> errors = new ArrayList<>(PostRules.bodyErrors(body, !files.isEmpty()));
    errors.addAll(AttachmentRules.idErrors(files));
    if (clientPostId == null) {
      errors.add(new FieldError("clientPostId", "REQUIRED"));
    }
    if (!errors.isEmpty()) {
      throw ApiException.validation(errors);
    }
    Creation result =
        posts.create(
            conversationId,
            userId,
            Objects.requireNonNull(clientPostId),
            parentId,
            body == null ? "" : body,
            files);
    if (result.outcome() == Outcome.NOT_FOUND) {
      throw notFound();
    }
    if (result.outcome() == Outcome.CONFLICT) {
      throw new ApiException(HttpStatus.CONFLICT, "CONFLICT");
    }
    if (result.outcome() == Outcome.PARTNER_LEFT) {
      throw new ApiException(HttpStatus.CONFLICT, "DM_PARTNER_LEFT");
    }
    if (result.outcome() == Outcome.ATTACHMENT_INVALID) {
      throw ApiException.validation(List.of(new FieldError("attachmentIds", "INVALID")));
    }
    if (result.outcome() == Outcome.ROOT_DELETED) {
      throw new ApiException(HttpStatus.CONFLICT, "THREAD_ROOT_DELETED");
    }
    Post post = Objects.requireNonNull(result.post());
    Map<Long, UserSummary> users = users(withRoot(post, result.root()));
    boolean isNew = result.outcome() == Outcome.CREATED;
    if (isNew) {
      publish(post, result.root(), users, result.notified());
    }
    if (result.startedDmIn() != null) {
      events.publishToConversation(
          conversationId,
          "conversation.added",
          Map.of("workspaceId", result.startedDmIn(), "conversationId", conversationId));
    }
    return new Created(isNew, post, result.root(), users);
  }

  /** 投稿の1件か、編集・削除・リアクションのあとの投稿と、投稿に出てくる人。返信を消したときは、返信の数の変わった元の投稿（{@code root}）も */
  public record Changed(Post post, @Nullable Post root, Map<Long, UserSummary> users) {}

  /**
   * 自分の投稿の本文を変え、確定したあとに参加者へ知らせる（F-32）。本文が同じなら、何も変えず、知らせもしない。添付があれば、本文を空にできる
   *
   * @throws ApiException 本文が決まりの外（400）。他人の投稿（403）。ない・見られない・消えた投稿（404）
   */
  public Changed edit(long postId, long userId, @Nullable String body) {
    // 添付があるかは、変えてよい人かを確かめてから見る
    List<FieldError> errors = PostRules.bodyErrors(body, true);
    if (!errors.isEmpty()) {
      throw ApiException.validation(errors);
    }
    boolean isEmpty = !PostRules.bodyErrors(body, false).isEmpty();
    return changed(posts.edit(postId, userId, body == null ? "" : body, isEmpty));
  }

  /**
   * 投稿を消し、確定したあとに参加者へ知らせる。使えるのは、書いた人と、チャンネルに参加しているオーナー（F-32・F-41）
   *
   * @throws ApiException 消してよい人でない（403）。ない・見られない・消えた投稿（404）
   */
  public Changed delete(long postId, long userId) {
    return changed(posts.delete(postId, userId));
  }

  /**
   * リアクションを付けるか外し、確定したあとに参加者へ知らせる（F-36）。もうそうなっていれば、何も変えず、知らせもしない
   *
   * @param on 付けるなら true、外すなら false
   * @throws ApiException 候補のほかの絵文字（400）。ない・見られない・消えた投稿（404）
   */
  public Changed react(long postId, long userId, String emoji, boolean on) {
    if (!Reaction.EMOJIS.contains(emoji)) {
      throw ApiException.validation(List.of(new FieldError("emoji", "INVALID")));
    }
    return changed(posts.react(postId, userId, emoji, on));
  }

  private Changed changed(Change result) {
    if (result.outcome() == Outcome.NOT_FOUND) {
      throw notFound();
    }
    if (result.outcome() == Outcome.BODY_REQUIRED) {
      throw ApiException.validation(List.of(new FieldError("body", "REQUIRED")));
    }
    if (result.outcome() == Outcome.FORBIDDEN) {
      throw new ApiException(HttpStatus.FORBIDDEN, "FORBIDDEN");
    }
    Post post = Objects.requireNonNull(result.post());
    Map<Long, UserSummary> users = users(withRoot(post, result.root()));
    if (result.outcome() == Outcome.CHANGED) {
      publish(post, result.root(), users, result.notified());
    }
    return new Changed(post, result.root(), users);
  }

  /** 返信と元の投稿は、同じ変更番号で変わるので、1つの知らせにまとめる。分けると、片方だけ届かなかったときに画面が抜けに気づけない */
  private void publish(
      Post post, @Nullable Post root, Map<Long, UserSummary> users, Set<Long> notified) {
    Map<String, Object> data = new HashMap<>();
    data.put("conversationId", post.conversationId());
    data.put("changeSeq", post.changeSeq());
    data.put("post", post);
    data.put("users", users);
    if (root != null) {
      data.put("root", root);
    }
    Long workspaceId = posts.workspaceId(post.conversationId());
    if (workspaceId != null) {
      data.put("workspaceId", workspaceId);
    }
    events.publishToConversation(post.conversationId(), "post.changed", data);
    if (workspaceId != null) {
      notifier.changed(workspaceId, post.conversationId(), notified);
    }
  }

  private static List<Post> withRoot(Post post, @Nullable Post root) {
    return root == null ? List.of(post) : List.of(post, root);
  }

  /**
   * 投稿の1件。画面が、投稿の場所（会話・スレッド・番号）を知るために使う
   *
   * @throws ApiException ない・見られない・消えた投稿（404）
   */
  public Changed find(long postId, long userId) {
    Post post = posts.find(postId, userId).orElseThrow(PostService::notFound);
    return new Changed(post, null, users(List.of(post)));
  }

  /**
   * 投稿の一覧。{@code lastSeq}・{@code hasBefore}・{@code hasAfter} は {@link Page}、{@code readSeq}・{@code
   * firstUnreadSeq} は {@link Position} と同じ
   *
   * @param readCounts 自分の投稿の、読んだ人の数（投稿の ID ごと。F-62）。0人の投稿と、他人の投稿は入らない
   */
  public record PostList(
      List<Post> posts,
      Map<Long, UserSummary> users,
      long lastSeq,
      boolean hasBefore,
      boolean hasAfter,
      long readSeq,
      @Nullable Long firstUnreadSeq,
      Map<Long, Integer> readCounts) {}

  /**
   * 本体の投稿を50件まで
   *
   * @throws ApiException 会話がない・見られない（404）
   */
  public PostList list(long conversationId, long userId, PostRange range) {
    // 投稿より先に読む。後に読むと、間に入って一覧にない投稿を、未読の始まりとして返してしまう
    Position position = reads.position(conversationId, userId).orElseThrow(PostService::notFound);
    Page page =
        posts.page(conversationId, userId, range, PAGE_SIZE).orElseThrow(PostService::notFound);
    return new PostList(
        page.posts(),
        users(page.posts()),
        page.lastSeq(),
        page.hasBefore(),
        page.hasAfter(),
        position.readSeq(),
        position.firstUnreadSeq(),
        readCounts(page.posts(), userId));
  }

  /** 自分の投稿の、読んだ人の数 */
  private Map<Long, Integer> readCounts(List<Post> posts, long userId) {
    return readCounts.of(
        posts.stream()
            .filter(p -> p.authorId() == userId && p.deletedAt() == null)
            .map(Post::id)
            .toList());
  }

  /**
   * スレッド。{@code root} は元の投稿、{@code firstUnreadSeq} は知らせた返信の未読の始まり、ほかは返信の一覧で {@link PostList} と同じ
   */
  public record ReplyList(
      Post root,
      List<Post> posts,
      Map<Long, UserSummary> users,
      long lastSeq,
      boolean hasBefore,
      boolean hasAfter,
      long readSeq,
      @Nullable Long firstUnreadSeq,
      Map<Long, Integer> readCounts) {}

  /**
   * 元の投稿と、返信を50件まで
   *
   * @throws ApiException 元の投稿がない・見られない、返信の ID（404）
   */
  public ReplyList replies(long rootId, long userId, PostRange range) {
    ActivityRepository.Position position = activity.position(rootId, userId);
    ThreadPage thread =
        posts.thread(rootId, userId, range, PAGE_SIZE).orElseThrow(PostService::notFound);
    Page page = thread.replies();
    List<Post> shown = new ArrayList<>(page.posts());
    shown.add(thread.root());
    return new ReplyList(
        thread.root(),
        page.posts(),
        users(shown),
        page.lastSeq(),
        page.hasBefore(),
        page.hasAfter(),
        position.readSeq(),
        position.firstUnreadSeq(),
        readCounts(shown, userId));
  }

  /**
   * 差分。{@code tooMany}・{@code lastSeq} は {@link Changes} と同じ
   *
   * @param readCounts 自分の新しい投稿の、読んだ人の数。読まれても投稿の変更番号は進まないので、変わっていない投稿の分も返す
   */
  public record ChangeList(
      boolean tooMany,
      List<Post> posts,
      Map<Long, UserSummary> users,
      long lastSeq,
      Map<Long, Integer> readCounts) {}

  /**
   * {@code since} より後に変わった投稿。消えた投稿と返信も含む（F-40）
   *
   * @throws ApiException 会話がない・見られない（404）
   */
  public ChangeList changes(long conversationId, long userId, long since) {
    Changes changes =
        posts
            .changes(conversationId, userId, since, MAX_CHANGES)
            .orElseThrow(PostService::notFound);
    return new ChangeList(
        changes.tooMany(),
        changes.posts(),
        users(changes.posts()),
        changes.lastSeq(),
        readCounts.ofLatest(conversationId, userId, MAX_READ_COUNTS));
  }

  /** 投稿に出てくる人の表示 */
  public Map<Long, UserSummary> users(Collection<Post> posts) {
    Map<Long, UserSummary> users = new HashMap<>();
    profiles
        .profiles(posts.stream().flatMap(PostService::people).distinct().toList())
        .forEach((id, profile) -> users.put(id, UserSummary.of(profile)));
    return users;
  }

  /** 投稿に出てくる人：書いた人、メンションされた人、リアクションを付けた人 */
  private static Stream<Long> people(Post post) {
    return Stream.of(
            Stream.of(post.authorId()),
            post.mentions().stream().map(Mention::userId),
            post.reactions().stream().flatMap(r -> r.userIds().stream()))
        .flatMap(people -> people);
  }

  private static ApiException notFound() {
    return new ApiException(HttpStatus.NOT_FOUND, "NOT_FOUND");
  }
}
