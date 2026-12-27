package com.okimoto.chat.post.service;

import com.okimoto.chat.common.calc.FieldError;
import com.okimoto.chat.common.service.ApiException;
import com.okimoto.chat.post.calc.Post;
import com.okimoto.chat.post.calc.PostRange;
import com.okimoto.chat.post.calc.PostRules;
import com.okimoto.chat.post.repository.PostRepository;
import com.okimoto.chat.post.repository.PostRepository.Change;
import com.okimoto.chat.post.repository.PostRepository.Changes;
import com.okimoto.chat.post.repository.PostRepository.Creation;
import com.okimoto.chat.post.repository.PostRepository.Outcome;
import com.okimoto.chat.post.repository.PostRepository.Page;
import com.okimoto.chat.profile.calc.UserSummary;
import com.okimoto.chat.profile.service.ProfileService;
import com.okimoto.chat.realtime.redis.EventPublisher;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import org.jspecify.annotations.Nullable;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

/** 投稿・編集・削除と、投稿の一覧（docs/api.md 2.4、docs/features.md F-30・F-32・F-39・F-41） */
@Service
public class PostService {

  /** 一度に返す投稿の数（docs/features.md F-39） */
  private static final int PAGE_SIZE = 50;

  /** 差分で返す投稿の数の上限（docs/api.md 2.4）。超えたら、画面は最新を取り直す */
  private static final int MAX_CHANGES = 200;

  private final PostRepository posts;
  private final ProfileService profiles;
  private final EventPublisher events;

  public PostService(PostRepository posts, ProfileService profiles, EventPublisher events) {
    this.posts = posts;
    this.profiles = profiles;
    this.events = events;
  }

  /**
   * 投稿の結果
   *
   * @param isNew 今回作ったか。送り直しで、先にできた投稿を返すときは false
   * @param users 投稿に出てくる人（ID ごと）
   */
  public record Created(boolean isNew, Post post, Map<Long, UserSummary> users) {}

  /**
   * 本体に投稿し、確定したあとに参加者へ知らせる。同じ {@code clientPostId} の投稿が先にできていれば、それを返して、もう一度は知らせない（AC-F30-4）
   *
   * @throws ApiException 入力が決まりの外（400）。会話がない・見られない（404）。{@code clientPostId} を別の会話で使っている（409 {@code
   *     CONFLICT}）。DM の相手がいない（409 {@code DM_PARTNER_LEFT}）
   */
  public Created create(
      long conversationId, long userId, @Nullable UUID clientPostId, @Nullable String body) {
    List<FieldError> errors = new ArrayList<>(PostRules.bodyErrors(body));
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
            Objects.requireNonNull(body));
    if (result.outcome() == Outcome.NOT_FOUND) {
      throw notFound();
    }
    if (result.outcome() == Outcome.CONFLICT) {
      throw new ApiException(HttpStatus.CONFLICT, "CONFLICT");
    }
    if (result.outcome() == Outcome.PARTNER_LEFT) {
      throw new ApiException(HttpStatus.CONFLICT, "DM_PARTNER_LEFT");
    }
    Post post = Objects.requireNonNull(result.post());
    Map<Long, UserSummary> users = users(List.of(post));
    boolean isNew = result.outcome() == Outcome.CREATED;
    if (isNew) {
      publish(post, users);
    }
    if (result.startedDmIn() != null) {
      events.publishToConversation(
          conversationId,
          "conversation.added",
          Map.of("workspaceId", result.startedDmIn(), "conversationId", conversationId));
    }
    return new Created(isNew, post, users);
  }

  /** 編集・削除のあとの投稿と、投稿に出てくる人 */
  public record Changed(Post post, Map<Long, UserSummary> users) {}

  /**
   * 自分の投稿の本文を変え、確定したあとに参加者へ知らせる（F-32）。本文が同じなら、何も変えず、知らせもしない
   *
   * @throws ApiException 本文が決まりの外（400）。他人の投稿（403）。ない・見られない・消えた投稿（404）
   */
  public Changed edit(long postId, long userId, @Nullable String body) {
    List<FieldError> errors = PostRules.bodyErrors(body);
    if (!errors.isEmpty()) {
      throw ApiException.validation(errors);
    }
    return changed(posts.edit(postId, userId, Objects.requireNonNull(body)));
  }

  /**
   * 投稿を消し、確定したあとに参加者へ知らせる。使えるのは、書いた人と、チャンネルに参加しているオーナー（F-32・F-41）
   *
   * @throws ApiException 消してよい人でない（403）。ない・見られない・消えた投稿（404）
   */
  public Changed delete(long postId, long userId) {
    return changed(posts.delete(postId, userId));
  }

  private Changed changed(Change result) {
    if (result.outcome() == Outcome.NOT_FOUND) {
      throw notFound();
    }
    if (result.outcome() == Outcome.FORBIDDEN) {
      throw new ApiException(HttpStatus.FORBIDDEN, "FORBIDDEN");
    }
    Post post = Objects.requireNonNull(result.post());
    Map<Long, UserSummary> users = users(List.of(post));
    if (result.outcome() == Outcome.CHANGED) {
      publish(post, users);
    }
    return new Changed(post, users);
  }

  private void publish(Post post, Map<Long, UserSummary> users) {
    events.publishToConversation(
        post.conversationId(),
        "post.changed",
        Map.of(
            "conversationId",
            post.conversationId(),
            "changeSeq",
            post.changeSeq(),
            "post",
            post,
            "users",
            users));
  }

  /** 投稿の一覧。{@code lastSeq}・{@code hasBefore}・{@code hasAfter} は {@link Page} と同じ */
  public record PostList(
      List<Post> posts,
      Map<Long, UserSummary> users,
      long lastSeq,
      boolean hasBefore,
      boolean hasAfter) {}

  /**
   * 本体の投稿を50件まで
   *
   * @throws ApiException 会話がない・見られない（404）
   */
  public PostList list(long conversationId, long userId, PostRange range) {
    Page page =
        posts.page(conversationId, userId, range, PAGE_SIZE).orElseThrow(PostService::notFound);
    return new PostList(
        page.posts(), users(page.posts()), page.lastSeq(), page.hasBefore(), page.hasAfter());
  }

  /** 差分。{@code tooMany}・{@code lastSeq} は {@link Changes} と同じ */
  public record ChangeList(
      boolean tooMany, List<Post> posts, Map<Long, UserSummary> users, long lastSeq) {}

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
        changes.tooMany(), changes.posts(), users(changes.posts()), changes.lastSeq());
  }

  private Map<Long, UserSummary> users(Collection<Post> posts) {
    Map<Long, UserSummary> users = new HashMap<>();
    profiles
        .profiles(posts.stream().map(Post::authorId).distinct().toList())
        .forEach((id, profile) -> users.put(id, UserSummary.of(profile)));
    return users;
  }

  private static ApiException notFound() {
    return new ApiException(HttpStatus.NOT_FOUND, "NOT_FOUND");
  }
}
