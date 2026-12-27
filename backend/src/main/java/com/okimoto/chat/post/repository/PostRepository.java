package com.okimoto.chat.post.repository;

import static com.okimoto.chat.jooq.Tables.CONVERSATIONS;
import static com.okimoto.chat.jooq.Tables.CONVERSATION_MEMBERS;
import static com.okimoto.chat.jooq.Tables.POSTS;
import static com.okimoto.chat.jooq.Tables.POST_MENTIONS;
import static com.okimoto.chat.jooq.Tables.REACTIONS;
import static com.okimoto.chat.jooq.Tables.USERS;
import static org.jooq.impl.DSL.arrayAgg;
import static org.jooq.impl.DSL.count;
import static org.jooq.impl.DSL.field;
import static org.jooq.impl.DSL.greatest;
import static org.jooq.impl.DSL.max;
import static org.jooq.impl.DSL.select;
import static org.jooq.impl.DSL.selectOne;
import static org.jooq.impl.DSL.val;

import com.okimoto.chat.activity.repository.ActivityItems;
import com.okimoto.chat.attachment.calc.Attachment;
import com.okimoto.chat.attachment.repository.AttachmentRepository;
import com.okimoto.chat.common.repository.VisibleConversations;
import com.okimoto.chat.jooq.tables.Posts;
import com.okimoto.chat.jooq.tables.records.PostsRecord;
import com.okimoto.chat.post.calc.Mention;
import com.okimoto.chat.post.calc.Mentions;
import com.okimoto.chat.post.calc.Post;
import com.okimoto.chat.post.calc.PostRange;
import com.okimoto.chat.post.calc.PostRange.From;
import com.okimoto.chat.post.calc.Reaction;
import com.okimoto.chat.workspace.calc.Membership;
import com.okimoto.chat.workspace.repository.Memberships;
import com.okimoto.chat.workspace.repository.Memberships.Lock;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import org.jooq.Condition;
import org.jooq.DSLContext;
import org.jooq.Field;
import org.jooq.SortField;
import org.jspecify.annotations.Nullable;
import org.springframework.stereotype.Repository;

/** 投稿（docs/database.md 3章 posts、4章、5章） */
@Repository
public class PostRepository {

  /** 本体の一覧に出すもの：返信でなく、消えていないか、消えたが返信がある（索引 {@code posts_listed} と同じ条件） */
  private static final Condition LISTED =
      POSTS.PARENT_ID.isNull().and(POSTS.DELETED_AT.isNull().or(POSTS.REPLY_COUNT.gt(0)));

  /** スレッドに出す返信：消えていないもの */
  private static Condition repliesOf(long rootId) {
    return POSTS.PARENT_ID.eq(rootId).and(POSTS.DELETED_AT.isNull());
  }

  /** 今の時刻。{@code now()} はトランザクションの始まりの時刻で、ロックを待つと古くなる */
  private static final Field<OffsetDateTime> NOW = field("clock_timestamp()", OffsetDateTime.class);

  private final DSLContext db;

  public PostRepository(DSLContext db) {
    this.db = db;
  }

  public enum Outcome {
    /** 作った */
    CREATED,
    /** 同じ {@code clientPostId} の投稿が、先にできていた（送り直し） */
    EXISTING,
    /** 編集した・削除した・リアクションを変えた */
    CHANGED,
    /** 本文やリアクションがもう同じなので、変えなかった */
    UNCHANGED,
    /** 会話や投稿がない・見られない。消えた投稿も同じ */
    NOT_FOUND,
    /** 見えるが、変えてよい人ではない */
    FORBIDDEN,
    /** 同じ {@code clientPostId} を、別の会話の投稿で使っている */
    CONFLICT,
    /** DM の相手が、ワークスペースにいない（AC-F31-4） */
    PARTNER_LEFT,
    /** 返信する元の投稿が消えている（AC-F33-4） */
    ROOT_DELETED,
    /** 付けられない添付がある（AC-F35-6） */
    ATTACHMENT_INVALID,
    /** 添付のない投稿の本文を、空にしようとした */
    BODY_REQUIRED
  }

  /**
   * 投稿の結果。{@code CREATED}・{@code EXISTING} のときだけ {@code post} がある
   *
   * @param root 返信なら、返信の数の変わった元の投稿
   * @param startedDmIn DM の最初の投稿なら、そのワークスペース。2人の一覧に、この DM が増える
   * @param notified 「メンションと返信」の数が変わった人
   */
  public record Creation(
      Outcome outcome,
      @Nullable Post post,
      @Nullable Post root,
      @Nullable Long startedDmIn,
      Set<Long> notified) {
    public Creation(Outcome outcome, @Nullable Post post) {
      this(outcome, post, null, null, Set.of());
    }
  }

  /**
   * 編集・削除・リアクションの結果。{@code CHANGED}・{@code UNCHANGED} のときだけ {@code post} がある
   *
   * @param root 返信を消したときの、返信の数の変わった元の投稿
   * @param notified 「メンションと返信」の一覧か数が変わった人
   */
  public record Change(
      Outcome outcome, @Nullable Post post, @Nullable Post root, Set<Long> notified) {
    public Change(Outcome outcome, @Nullable Post post) {
      this(outcome, post, null, Set.of());
    }
  }

  /**
   * 自分の投稿の本文を変える（AC-F32-1）。{@code body} は決まりの内のもの。返ったときには確定している
   *
   * @param isEmpty 本文が空か。空にできるのは、添付のある投稿だけ
   */
  public Change edit(long postId, long userId, String body, boolean isEmpty) {
    Set<String> mentioned = Mentions.usernames(body);
    return change(
        postId,
        userId,
        Permitted.AUTHOR,
        mentioned,
        (tx, changeSeq, target) -> {
          if (isEmpty && !AttachmentRepository.existsOn(tx, postId)) {
            throw new Cancelled(Outcome.BODY_REQUIRED);
          }
          PostsRecord edited =
              tx.update(POSTS)
                  .set(POSTS.BODY, body)
                  .set(POSTS.EDITED_AT, NOW)
                  .set(POSTS.CHANGE_SEQ, changeSeq)
                  .where(POSTS.ID.eq(postId).and(POSTS.DELETED_AT.isNull()))
                  .and(POSTS.BODY.ne(body))
                  .returning()
                  .fetchOne();
          if (edited != null) {
            Set<Long> before = ActivityItems.mentioned(tx, target.isDm(), edited);
            deleteMentions(tx, postId);
            addMentions(tx, edited.getConversationId(), postId, mentioned);
            Set<Long> after = ActivityItems.mentioned(tx, target.isDm(), edited);
            target
                .notified()
                .addAll(ActivityItems.edited(tx, target.workspaceId(), edited, before, after));
          }
          return edited;
        });
  }

  /** 投稿を消す（AC-F32-2・AC-F41-1）。行は残し、本文・メンション・添付・リアクションを消す。返ったときには確定している */
  public Change delete(long postId, long userId) {
    return change(
        postId,
        userId,
        Permitted.AUTHOR_OR_OWNER,
        Set.of(),
        (tx, changeSeq, target) -> {
          deleteMentions(tx, postId);
          target.notified().addAll(ActivityItems.deleted(tx, postId));
          AttachmentRepository.deleteOf(tx, postId);
          tx.deleteFrom(REACTIONS).where(REACTIONS.POST_ID.eq(postId)).execute();
          return tx.update(POSTS)
              .setNull(POSTS.BODY)
              .set(POSTS.DELETED_AT, NOW)
              .set(POSTS.CHANGE_SEQ, changeSeq)
              .where(POSTS.ID.eq(postId).and(POSTS.DELETED_AT.isNull()))
              .returning()
              .fetchOne();
        });
  }

  /**
   * リアクションを付けるか外す（F-36）。もうそうなっていれば {@code UNCHANGED}。返ったときには確定している
   *
   * @param emoji {@link Reaction#EMOJIS} のどれか
   * @param on 付けるなら true、外すなら false
   */
  public Change react(long postId, long userId, String emoji, boolean on) {
    return change(
        postId,
        userId,
        Permitted.PARTICIPANT,
        Set.of(),
        (tx, changeSeq, target) -> {
          int count =
              on
                  ? tx.insertInto(REACTIONS, REACTIONS.POST_ID, REACTIONS.EMOJI, REACTIONS.USER_ID)
                      .values(postId, emoji, userId)
                      .onConflictDoNothing()
                      .execute()
                  : tx.deleteFrom(REACTIONS)
                      .where(REACTIONS.POST_ID.eq(postId))
                      .and(REACTIONS.EMOJI.eq(emoji))
                      .and(REACTIONS.USER_ID.eq(userId))
                      .execute();
          return count == 0
              ? null
              : tx.update(POSTS)
                  .set(POSTS.CHANGE_SEQ, changeSeq)
                  .where(POSTS.ID.eq(postId).and(POSTS.DELETED_AT.isNull()))
                  .returning()
                  .fetchOne();
        });
  }

  /** 投稿を変えてよい人 */
  private enum Permitted {
    AUTHOR,
    /** 書いた人と、チャンネルに参加しているオーナー */
    AUTHOR_OR_OWNER,
    PARTICIPANT
  }

  /**
   * 変える投稿のある場所
   *
   * @param notified 「メンションと返信」の一覧か数が変わった人を、ここに足す
   */
  private record Target(long workspaceId, boolean isDm, Set<Long> notified) {}

  /** 投稿の行を変える。変えるものがなければ null */
  private interface RowChange {
    @Nullable PostsRecord apply(DSLContext tx, long changeSeq, Target target);
  }

  /**
   * 変えてよい人かを確かめ、会話の番号を進めてから、投稿の行を変える（docs/database.md 5章・6章）
   *
   * @param mentioned 変えたあとの本文の、メンションの書き方のユーザーID
   */
  private Change change(
      long postId, long userId, Permitted permitted, Set<String> mentioned, RowChange rowChange) {
    try {
      return db.transactionResult(configuration -> {
        DSLContext tx = configuration.dsl();
        var found =
            tx.select(
                    CONVERSATIONS.ID,
                    CONVERSATIONS.WORKSPACE_ID,
                    CONVERSATIONS.KIND,
                    POSTS.AUTHOR_ID)
                .from(POSTS)
                .join(CONVERSATIONS)
                .on(CONVERSATIONS.ID.eq(POSTS.CONVERSATION_ID))
                .where(POSTS.ID.eq(postId).and(POSTS.DELETED_AT.isNull()))
                .and(VisibleConversations.visible(CONVERSATIONS.ID, val(userId)))
                .fetchOne();
        if (found == null) {
          return new Change(Outcome.NOT_FOUND, null);
        }
        long conversationId = found.value1();
        if (permitted == Permitted.PARTICIPANT) {
          // 人の行を、会話の行より先に押さえる。理由は create と同じ
          tx.selectOne().from(USERS).where(USERS.ID.eq(userId)).forKeyShare().execute();
        } else if (found.value4() != userId) {
          // ワークスペースの行を、会話の行より先に押さえる。同時の譲渡と順番を決める
          boolean allowed =
              permitted == Permitted.AUTHOR_OR_OWNER
                  && found.value3().equals("channel")
                  && Memberships.of(tx, found.value2(), userId, Lock.SHARE) == Membership.OWNER;
          if (!allowed) {
            return new Change(Outcome.FORBIDDEN, null);
          }
        }
        lockMentioned(tx, conversationId, mentioned);
        Long changeSeq =
            tx.update(CONVERSATIONS)
                .set(CONVERSATIONS.LAST_SEQ, CONVERSATIONS.LAST_SEQ.plus(1))
                .where(CONVERSATIONS.ID.eq(conversationId))
                .returning(CONVERSATIONS.LAST_SEQ)
                .fetchOne(CONVERSATIONS.LAST_SEQ);
        // ロックを待つ間に、外されたり、会話が消えたりしていないか（投稿と同じ）
        if (changeSeq == null || !visible(tx, conversationId, userId)) {
          throw new Cancelled(Outcome.NOT_FOUND);
        }
        Target target = new Target(found.value2(), found.value3().equals("dm"), new HashSet<>());
        PostsRecord changed = rowChange.apply(tx, changeSeq, target);
        if (changed == null) {
          throw new Cancelled(Outcome.UNCHANGED);
        }
        boolean isDeletedReply = changed.getParentId() != null && changed.getDeletedAt() != null;
        return new Change(
            Outcome.CHANGED,
            toPost(tx, changed),
            isDeletedReply ? recountReplies(tx, changed.getParentId(), changeSeq) : null,
            target.notified());
      });
    } catch (Cancelled e) {
      return e.outcome == Outcome.UNCHANGED ? unchanged(postId) : new Change(e.outcome, null);
    }
  }

  /**
   * 元の投稿の、返信の数を1つ増やす。変更番号は、返信と同じにする（docs/database.md 5章の3）。
   * 返信の数に比例して遅くならないように、数え直さない。会話の行をロックしたあとに呼ぶので、同時の返信・削除と混ざらない
   */
  private static Post countReply(DSLContext tx, long rootId, PostsRecord reply) {
    PostsRecord root =
        tx.update(POSTS)
            .set(POSTS.REPLY_COUNT, POSTS.REPLY_COUNT.plus(1))
            .set(POSTS.LAST_REPLY_AT, reply.getCreatedAt())
            .set(POSTS.CHANGE_SEQ, reply.getSeq())
            .where(POSTS.ID.eq(rootId))
            .returning()
            .fetchSingle();
    return toPost(tx, root);
  }

  /** 返信を消したあと。最後の返信が消えたかもしれないので、数え直す。ほかは {@link #countReply} と同じ */
  private static Post recountReplies(DSLContext tx, long rootId, long changeSeq) {
    Posts reply = POSTS.as("reply");
    Condition isLeft = reply.PARENT_ID.eq(rootId).and(reply.DELETED_AT.isNull());
    PostsRecord root =
        tx.update(POSTS)
            .set(POSTS.REPLY_COUNT, field(select(count()).from(reply).where(isLeft)))
            .set(
                POSTS.LAST_REPLY_AT, field(select(max(reply.CREATED_AT)).from(reply).where(isLeft)))
            .set(POSTS.CHANGE_SEQ, changeSeq)
            .where(POSTS.ID.eq(rootId))
            .returning()
            .fetchSingle();
    return toPost(tx, root);
  }

  /** 行が変わらなかった理由を分ける：もう同じか、ロックを待つ間に消えたか */
  private Change unchanged(long postId) {
    PostsRecord found =
        db.selectFrom(POSTS).where(POSTS.ID.eq(postId).and(POSTS.DELETED_AT.isNull())).fetchOne();
    return found == null
        ? new Change(Outcome.NOT_FOUND, null)
        : new Change(Outcome.UNCHANGED, toPost(db, found));
  }

  /** 進めた変更番号ごと取り消す */
  private static final class Cancelled extends RuntimeException {
    private final Outcome outcome;

    Cancelled(Outcome outcome) {
      super(null, null, false, false);
      this.outcome = outcome;
    }
  }

  /**
   * 本体に投稿するか、スレッドに返信する（AC-F30-1・AC-F33-1）。{@code body} は決まりの内のもの。返ったときには確定している
   *
   * <p>会話の行の {@code last_seq}
   * を進めてロックし、同じ会話の投稿を1つずつ並べる（AC-F30-5）。作れなかったときは番号ごと取り消す（番号が飛ぶと、画面が抜けと見て差分を取りに来るため）
   *
   * @param parentId 返信なら、元の投稿。同じ会話の、本体の投稿でなければ {@code NOT_FOUND}
   * @param attachmentIds 付ける順。1つでも付けられなければ、投稿しない
   */
  public Creation create(
      long conversationId,
      long authorId,
      UUID clientPostId,
      @Nullable Long parentId,
      String body,
      List<Long> attachmentIds) {
    Set<String> mentioned = Mentions.usernames(body);
    try {
      return db.transactionResult(configuration -> {
        DSLContext tx = configuration.dsl();
        // 人の行を、会話の行より先に押さえる（docs/database.md 6章の順）。あとの追加で外部キーの確かめが人の行を押さえるので、
        // 先に会話を押さえると、本人の同時の退会（人 → 会話の順）と互いに待ち合う
        tx.selectOne().from(USERS).where(USERS.ID.eq(authorId)).forKeyShare().execute();
        // 見られない人には、会話の行をロックさせない
        if (!visible(tx, conversationId, authorId)) {
          return new Creation(Outcome.NOT_FOUND, null);
        }
        lockMentioned(tx, conversationId, mentioned);
        var conversation =
            tx.update(CONVERSATIONS)
                .set(CONVERSATIONS.LAST_SEQ, CONVERSATIONS.LAST_SEQ.plus(1))
                // 返信では、最後の投稿の日時を変えない
                .set(
                    CONVERSATIONS.LAST_POST_AT,
                    parentId == null
                        ? greatest(CONVERSATIONS.LAST_POST_AT, NOW)
                        : CONVERSATIONS.LAST_POST_AT)
                .where(CONVERSATIONS.ID.eq(conversationId))
                .returning(CONVERSATIONS.LAST_SEQ, CONVERSATIONS.KIND, CONVERSATIONS.WORKSPACE_ID)
                .fetchOne();
        // ロックを待つ間に、会話が消えたり、参加者から外されたりしていないか。別の文で読まないと、待つ前の値のままになる（docs/database.md 6章）
        if (conversation == null || !visible(tx, conversationId, authorId)) {
          throw new Cancelled(Outcome.NOT_FOUND);
        }
        long seq = conversation.getLastSeq();
        boolean isDm = conversation.getKind().equals("dm");
        // 削除も会話の行をロックするので、ここで読んだあとに元の投稿が消えることはない
        PostsRecord root = parentId == null ? null : root(tx, conversationId, parentId);
        if (parentId != null && root == null) {
          throw new Cancelled(Outcome.NOT_FOUND);
        }
        PostsRecord inserted =
            tx.insertInto(
                    POSTS,
                    POSTS.CONVERSATION_ID,
                    POSTS.PARENT_ID,
                    POSTS.AUTHOR_ID,
                    POSTS.CLIENT_POST_ID,
                    POSTS.BODY,
                    POSTS.SEQ,
                    POSTS.CHANGE_SEQ)
                .values(conversationId, parentId, authorId, clientPostId, body, seq, seq)
                .onConflict(POSTS.AUTHOR_ID, POSTS.CLIENT_POST_ID)
                .doNothing()
                .returning()
                .fetchOne();
        if (inserted == null) {
          throw new Cancelled(Outcome.EXISTING);
        }
        // 先にできていた投稿の送り直しは、元の投稿が消えたり相手がいなくなったりしたあとでも返せるように、作れると分かってから確かめる
        if (root != null && root.getDeletedAt() != null) {
          throw new Cancelled(Outcome.ROOT_DELETED);
        }
        if (isDm && !partnerIsMember(tx, conversationId, authorId)) {
          throw new Cancelled(Outcome.PARTNER_LEFT);
        }
        if (!AttachmentRepository.attach(
            tx, inserted.getId(), conversationId, authorId, attachmentIds)) {
          throw new Cancelled(Outcome.ATTACHMENT_INVALID);
        }
        addMentions(tx, conversationId, inserted.getId(), mentioned);
        if (root != null) {
          ActivityItems.follow(tx, root, inserted);
        }
        Set<Long> notified =
            root == null && mentioned.isEmpty()
                ? Set.of()
                : ActivityItems.added(tx, conversation.getWorkspaceId(), isDm, inserted);
        // 編集も削除も投稿のあとにしか起きないので、1番は最初の投稿
        return new Creation(
            Outcome.CREATED,
            toPost(tx, inserted),
            parentId == null ? null : countReply(tx, parentId, inserted),
            isDm && seq == 1 ? conversation.getWorkspaceId() : null,
            notified);
      });
    } catch (Cancelled e) {
      return e.outcome == Outcome.EXISTING
          ? existing(conversationId, authorId, clientPostId, parentId)
          : new Creation(e.outcome, null);
    }
  }

  /** この会話の、本体の投稿。消えたものも返す。なければ null */
  private static @Nullable PostsRecord root(DSLContext db, long conversationId, long postId) {
    return db.selectFrom(POSTS)
        .where(POSTS.ID.eq(postId).and(POSTS.PARENT_ID.isNull()))
        .and(POSTS.CONVERSATION_ID.eq(conversationId))
        .fetchOne();
  }

  /**
   * メンションされる人の行を、会話の行より先に押さえる（docs/database.md 6章の順）。メンションの行を足すときに、外部キーの確かめが人の行を押さえるので、
   * 先に会話を押さえると、その人の同時の退会（人 → 会話の順）と互いに待ち合う
   */
  private static void lockMentioned(DSLContext tx, long conversationId, Set<String> usernames) {
    if (!usernames.isEmpty()) {
      tx.select(USERS.ID)
          .from(USERS)
          .where(isParticipant(conversationId, usernames))
          .orderBy(USERS.ID)
          .forKeyShare()
          .execute();
    }
  }

  private static void deleteMentions(DSLContext tx, long postId) {
    tx.deleteFrom(POST_MENTIONS).where(POST_MENTIONS.POST_ID.eq(postId)).execute();
  }

  /** 参加者だけを、メンションとして残す（AC-F37-3）。会話の行をロックしたあとに呼ぶ */
  private static void addMentions(
      DSLContext tx, long conversationId, long postId, Set<String> usernames) {
    if (!usernames.isEmpty()) {
      tx.insertInto(POST_MENTIONS, POST_MENTIONS.POST_ID, POST_MENTIONS.USER_ID)
          .select(
              select(val(postId), USERS.ID)
                  .from(USERS)
                  .where(isParticipant(conversationId, usernames)))
          .execute();
    }
  }

  private static Condition isParticipant(long conversationId, Set<String> usernames) {
    return USERS
        .USERNAME
        .in(usernames)
        .and(VisibleConversations.visible(val(conversationId), USERS.ID));
  }

  private static boolean partnerIsMember(DSLContext tx, long conversationId, long authorId) {
    return tx.fetchExists(
        selectOne()
            .from(CONVERSATION_MEMBERS)
            .where(CONVERSATION_MEMBERS.CONVERSATION_ID.eq(conversationId))
            .and(CONVERSATION_MEMBERS.USER_ID.ne(authorId))
            .and(
                VisibleConversations.visible(
                    CONVERSATION_MEMBERS.CONVERSATION_ID, CONVERSATION_MEMBERS.USER_ID)));
  }

  private Creation existing(
      long conversationId, long authorId, UUID clientPostId, @Nullable Long parentId) {
    PostsRecord found =
        db.selectFrom(POSTS)
            .where(POSTS.AUTHOR_ID.eq(authorId))
            .and(POSTS.CLIENT_POST_ID.eq(clientPostId))
            .fetchOne();
    // 取り消してから読むまでの間に、会話ごと消えた
    if (found == null) {
      return new Creation(Outcome.NOT_FOUND, null);
    }
    if (found.getConversationId() != conversationId
        || !Objects.equals(found.getParentId(), parentId)) {
      return new Creation(Outcome.CONFLICT, null);
    }
    PostsRecord root = parentId == null ? null : root(db, conversationId, parentId);
    return new Creation(
        Outcome.EXISTING,
        toPost(db, found),
        root == null ? null : toPost(db, root),
        null,
        Set.of());
  }

  /**
   * 本体か、スレッドの返信の一覧
   *
   * @param posts 古い順
   * @param lastSeq 会話の変更番号。画面は、ここまで反映したとみなす（docs/api.md 5章）
   * @param hasBefore {@code posts} より前に、まだ投稿がある
   * @param hasAfter {@code posts} より後に、まだ投稿がある
   */
  public record Page(List<Post> posts, long lastSeq, boolean hasBefore, boolean hasAfter) {}

  /**
   * {@code viewerId} が会話を見られるなら、本体の投稿を {@code size} 件まで（F-39）
   *
   * <p>{@code lastSeq}
   * は、投稿より<b>先に</b>読む。後に読むと、間に入った投稿が一覧にないのに「反映済み」になり、画面が取りこぼす。先に読めば、間に入った投稿は一覧にあるか、あとで知らせが届く
   */
  public Optional<Page> page(long conversationId, long viewerId, PostRange range, int size) {
    Long lastSeq = visibleLastSeq(conversationId, viewerId);
    if (lastSeq == null) {
      return Optional.empty();
    }
    Condition listed = POSTS.CONVERSATION_ID.eq(conversationId).and(LISTED);
    return Optional.of(page(listed, lastSeq, range, size));
  }

  /** {@code viewerId} が見られる、消えていない投稿の1件 */
  public Optional<Post> find(long postId, long viewerId) {
    return db.selectFrom(POSTS)
        .where(POSTS.ID.eq(postId).and(POSTS.DELETED_AT.isNull()))
        .and(VisibleConversations.visible(POSTS.CONVERSATION_ID, val(viewerId)))
        .fetchOptional()
        .map(row -> toPost(db, row));
  }

  /** スレッド。{@code root} は元の投稿（消えていて、返信だけが残っていることもある） */
  public record ThreadPage(Post root, Page replies) {}

  /**
   * {@code viewerId} が元の投稿を見られるなら、返信を {@code size} 件まで（F-33・F-39）。返信の ID では開けない
   *
   * <p>{@code lastSeq} と元の投稿は、返信より先に読む。理由は {@link #page(long, long, PostRange, int)} と同じ
   */
  public Optional<ThreadPage> thread(long rootId, long viewerId, PostRange range, int size) {
    var found =
        db.select(POSTS, CONVERSATIONS.LAST_SEQ)
            .from(POSTS)
            .join(CONVERSATIONS)
            .on(CONVERSATIONS.ID.eq(POSTS.CONVERSATION_ID))
            .where(POSTS.ID.eq(rootId).and(LISTED))
            .and(VisibleConversations.visible(CONVERSATIONS.ID, val(viewerId)))
            .fetchOne();
    if (found == null) {
      return Optional.empty();
    }
    return Optional.of(
        new ThreadPage(
            toPost(db, found.value1()), page(repliesOf(rootId), found.value2(), range, size)));
  }

  /**
   * @param listed 一覧に出すもの
   */
  private Page page(Condition listed, long lastSeq, PostRange range, int size) {
    long seq = range.seq();
    if (range.from() == From.AFTER) {
      Slice newer = newer(listed, seq, size);
      boolean hasBefore = db.fetchExists(POSTS, listed, POSTS.SEQ.le(seq));
      return new Page(newer.posts(), lastSeq, hasBefore, newer.more());
    }
    if (range.from() == From.BEFORE) {
      Slice older = older(listed.and(POSTS.SEQ.lt(seq)), size);
      boolean hasAfter = db.fetchExists(POSTS, listed, POSTS.SEQ.ge(seq));
      return new Page(older.posts(), lastSeq, older.more(), hasAfter);
    }
    if (range.from() == From.AROUND) {
      Slice older = older(listed.and(POSTS.SEQ.le(seq)), size / 2);
      Slice newer = newer(listed, seq, size - size / 2);
      List<Post> posts = new ArrayList<>(older.posts());
      posts.addAll(newer.posts());
      return new Page(posts, lastSeq, older.more(), newer.more());
    }
    Slice latest = older(listed, size);
    return new Page(latest.posts(), lastSeq, latest.more(), false);
  }

  /**
   * 変わった投稿（F-40）
   *
   * @param tooMany 決めた数を超えた。{@code posts} は空
   * @param posts 変わった順。消えた投稿と返信も含む
   * @param lastSeq 会話の変更番号。投稿より先に読む理由は {@link #page} と同じ
   */
  public record Changes(boolean tooMany, List<Post> posts, long lastSeq) {}

  /** {@code viewerId} が会話を見られるなら、{@code since} より後に変わった投稿を {@code limit} 件まで */
  public Optional<Changes> changes(long conversationId, long viewerId, long since, int limit) {
    Long lastSeq = visibleLastSeq(conversationId, viewerId);
    if (lastSeq == null) {
      return Optional.empty();
    }
    // 1件多く読み、超えたかを知る
    List<PostsRecord> rows =
        db.selectFrom(POSTS)
            .where(POSTS.CONVERSATION_ID.eq(conversationId))
            .and(POSTS.CHANGE_SEQ.gt(since))
            .orderBy(POSTS.CHANGE_SEQ)
            .limit(limit + 1)
            .fetch();
    boolean tooMany = rows.size() > limit;
    return Optional.of(new Changes(tooMany, tooMany ? List.of() : toPosts(db, rows), lastSeq));
  }

  /** 会話のワークスペース。会話が消えていれば null */
  public @Nullable Long workspaceId(long conversationId) {
    return db.select(CONVERSATIONS.WORKSPACE_ID)
        .from(CONVERSATIONS)
        .where(CONVERSATIONS.ID.eq(conversationId))
        .fetchOne(CONVERSATIONS.WORKSPACE_ID);
  }

  /** 会話の変更番号。見られなければ null */
  private @Nullable Long visibleLastSeq(long conversationId, long viewerId) {
    return db.select(CONVERSATIONS.LAST_SEQ)
        .from(CONVERSATIONS)
        .where(CONVERSATIONS.ID.eq(conversationId))
        .and(VisibleConversations.visible(CONVERSATIONS.ID, val(viewerId)))
        .fetchOne(CONVERSATIONS.LAST_SEQ);
  }

  /** 続けて並ぶ投稿（古い順）と、その先にまだあるか */
  private record Slice(List<Post> posts, boolean more) {}

  /** 条件に合うもののうち、新しいほうから {@code size} 件 */
  private Slice older(Condition scope, int size) {
    Slice newestFirst = slice(scope, POSTS.SEQ.desc(), size);
    return new Slice(newestFirst.posts().reversed(), newestFirst.more());
  }

  /** この番号より後の、古いほうから {@code size} 件 */
  private Slice newer(Condition listed, long seq, int size) {
    return slice(listed.and(POSTS.SEQ.gt(seq)), POSTS.SEQ.asc(), size);
  }

  /** 1件多く読み、その先があるかを知る */
  private Slice slice(Condition scope, SortField<Long> order, int size) {
    List<PostsRecord> rows =
        db.selectFrom(POSTS).where(scope).orderBy(order).limit(size + 1).fetch();
    boolean more = rows.size() > size;
    return new Slice(toPosts(db, more ? rows.subList(0, size) : rows), more);
  }

  private static boolean visible(DSLContext tx, long conversationId, long userId) {
    return tx.fetchExists(
        selectOne().where(VisibleConversations.visible(val(conversationId), val(userId))));
  }

  private static Post toPost(DSLContext db, PostsRecord row) {
    return toPosts(db, List.of(row)).getFirst();
  }

  /** メンション・添付・リアクションは、投稿の数によらず1回ずつの問い合わせで読む */
  public static List<Post> toPosts(DSLContext db, List<PostsRecord> rows) {
    List<Long> ids = rows.stream().map(PostsRecord::getId).toList();
    Map<Long, List<Attachment>> attachments = AttachmentRepository.ofPosts(db, ids);
    Map<Long, List<Mention>> mentions =
        db.select(POST_MENTIONS.POST_ID, USERS.ID, USERS.USERNAME)
            .from(POST_MENTIONS)
            .join(USERS)
            .on(USERS.ID.eq(POST_MENTIONS.USER_ID))
            .where(POST_MENTIONS.POST_ID.in(ids))
            .orderBy(USERS.ID)
            .fetchGroups(
                POST_MENTIONS.POST_ID, found -> new Mention(found.value2(), found.value3()));
    Map<Long, List<Reaction>> reactions = reactionsOf(db, ids);
    return rows.stream()
        .map(row ->
            toPost(
                row,
                mentions.getOrDefault(row.getId(), List.of()),
                attachments.getOrDefault(row.getId(), List.of()),
                reactions.getOrDefault(row.getId(), List.of())))
        .toList();
  }

  /** 投稿ごとの、候補の順のリアクション。付いていない投稿は入らない */
  private static Map<Long, List<Reaction>> reactionsOf(DSLContext db, List<Long> postIds) {
    return db.select(
            REACTIONS.POST_ID,
            REACTIONS.EMOJI,
            arrayAgg(REACTIONS.USER_ID).orderBy(REACTIONS.USER_ID))
        .from(REACTIONS)
        .where(REACTIONS.POST_ID.in(postIds))
        .groupBy(REACTIONS.POST_ID, REACTIONS.EMOJI)
        .fetch()
        .sortAsc(REACTIONS.EMOJI, Comparator.comparingInt(Reaction.EMOJIS::indexOf))
        .intoGroups(
            REACTIONS.POST_ID, found -> new Reaction(found.value2(), List.of(found.value3())));
  }

  private static Post toPost(
      PostsRecord row,
      List<Mention> mentions,
      List<Attachment> attachments,
      List<Reaction> reactions) {
    return new Post(
        row.getId(),
        row.getConversationId(),
        row.getParentId(),
        row.getAuthorId(),
        row.getSeq(),
        row.getChangeSeq(),
        row.getBody(),
        mentions,
        attachments,
        reactions,
        row.getReplyCount(),
        instant(row.getLastReplyAt()),
        Objects.requireNonNull(instant(row.getCreatedAt())),
        instant(row.getEditedAt()),
        instant(row.getDeletedAt()));
  }

  private static @Nullable Instant instant(@Nullable OffsetDateTime time) {
    return time == null ? null : time.toInstant();
  }
}
