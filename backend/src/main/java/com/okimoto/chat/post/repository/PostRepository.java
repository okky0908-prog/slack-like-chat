package com.okimoto.chat.post.repository;

import static com.okimoto.chat.jooq.Tables.CONVERSATIONS;
import static com.okimoto.chat.jooq.Tables.POSTS;
import static com.okimoto.chat.jooq.Tables.USERS;
import static org.jooq.impl.DSL.field;
import static org.jooq.impl.DSL.greatest;
import static org.jooq.impl.DSL.noCondition;
import static org.jooq.impl.DSL.selectOne;
import static org.jooq.impl.DSL.val;

import com.okimoto.chat.common.repository.VisibleConversations;
import com.okimoto.chat.jooq.tables.records.PostsRecord;
import com.okimoto.chat.post.calc.Post;
import com.okimoto.chat.post.calc.PostRange;
import com.okimoto.chat.post.calc.PostRange.From;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;
import org.jooq.Condition;
import org.jooq.DSLContext;
import org.jooq.SortField;
import org.jspecify.annotations.Nullable;
import org.springframework.stereotype.Repository;

/** 投稿（docs/database.md 3章 posts、4章、5章） */
@Repository
public class PostRepository {

  /** 本体の一覧に出すもの：返信でなく、消えていないか、消えたが返信がある（索引 {@code posts_listed} と同じ条件） */
  private static final Condition LISTED =
      POSTS.PARENT_ID.isNull().and(POSTS.DELETED_AT.isNull().or(POSTS.REPLY_COUNT.gt(0)));

  private final DSLContext db;

  public PostRepository(DSLContext db) {
    this.db = db;
  }

  public enum Outcome {
    /** 作った */
    CREATED,
    /** 同じ {@code clientPostId} の投稿が、先にできていた（送り直し） */
    EXISTING,
    /** 会話がない・見られない */
    NOT_FOUND,
    /** 同じ {@code clientPostId} を、別の会話の投稿で使っている */
    CONFLICT
  }

  /** 投稿の結果。{@code CREATED}・{@code EXISTING} のときだけ {@code post} がある */
  public record Creation(Outcome outcome, @Nullable Post post) {}

  /** 進めた変更番号ごと取り消す */
  private static final class Cancelled extends RuntimeException {
    private final Outcome outcome;

    Cancelled(Outcome outcome) {
      super(null, null, false, false);
      this.outcome = outcome;
    }
  }

  /**
   * 本体に投稿する（AC-F30-1）。{@code body} は決まりの内のもの。返ったときには確定している
   *
   * <p>会話の行の {@code last_seq}
   * を進めてロックし、同じ会話の投稿を1つずつ並べる（AC-F30-5）。作れなかったときは番号ごと取り消す（番号が飛ぶと、画面が抜けと見て差分を取りに来るため）
   */
  public Creation create(long conversationId, long authorId, UUID clientPostId, String body) {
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
        var clock = field("clock_timestamp()", OffsetDateTime.class);
        Long seq =
            tx.update(CONVERSATIONS)
                .set(CONVERSATIONS.LAST_SEQ, CONVERSATIONS.LAST_SEQ.plus(1))
                .set(CONVERSATIONS.LAST_POST_AT, greatest(CONVERSATIONS.LAST_POST_AT, clock))
                .where(CONVERSATIONS.ID.eq(conversationId))
                .returning(CONVERSATIONS.LAST_SEQ)
                .fetchOne(CONVERSATIONS.LAST_SEQ);
        // ロックを待つ間に、会話が消えたり、参加者から外されたりしていないか。別の文で読まないと、待つ前の値のままになる（docs/database.md 6章）
        if (seq == null || !visible(tx, conversationId, authorId)) {
          throw new Cancelled(Outcome.NOT_FOUND);
        }
        PostsRecord inserted =
            tx.insertInto(
                    POSTS,
                    POSTS.CONVERSATION_ID,
                    POSTS.AUTHOR_ID,
                    POSTS.CLIENT_POST_ID,
                    POSTS.BODY,
                    POSTS.SEQ,
                    POSTS.CHANGE_SEQ)
                .values(conversationId, authorId, clientPostId, body, seq, seq)
                .onConflict(POSTS.AUTHOR_ID, POSTS.CLIENT_POST_ID)
                .doNothing()
                .returning()
                .fetchOne();
        if (inserted == null) {
          throw new Cancelled(Outcome.EXISTING);
        }
        return new Creation(Outcome.CREATED, toPost(inserted));
      });
    } catch (Cancelled e) {
      return e.outcome == Outcome.EXISTING
          ? existing(conversationId, authorId, clientPostId)
          : new Creation(e.outcome, null);
    }
  }

  private Creation existing(long conversationId, long authorId, UUID clientPostId) {
    PostsRecord found =
        db.selectFrom(POSTS)
            .where(POSTS.AUTHOR_ID.eq(authorId))
            .and(POSTS.CLIENT_POST_ID.eq(clientPostId))
            .fetchOne();
    // 取り消してから読むまでの間に、会話ごと消えた
    if (found == null) {
      return new Creation(Outcome.NOT_FOUND, null);
    }
    return found.getConversationId() == conversationId
        ? new Creation(Outcome.EXISTING, toPost(found))
        : new Creation(Outcome.CONFLICT, null);
  }

  /**
   * 本体の一覧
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
    Long lastSeq =
        db.select(CONVERSATIONS.LAST_SEQ)
            .from(CONVERSATIONS)
            .where(CONVERSATIONS.ID.eq(conversationId))
            .and(VisibleConversations.visible(CONVERSATIONS.ID, val(viewerId)))
            .fetchOne(CONVERSATIONS.LAST_SEQ);
    if (lastSeq == null) {
      return Optional.empty();
    }
    long seq = range.seq();
    if (range.from() == From.AFTER) {
      Slice newer = newer(conversationId, seq, size);
      boolean hasBefore = exists(conversationId, POSTS.SEQ.le(seq));
      return Optional.of(new Page(newer.posts(), lastSeq, hasBefore, newer.more()));
    }
    if (range.from() == From.BEFORE) {
      Slice older = older(conversationId, POSTS.SEQ.lt(seq), size);
      boolean hasAfter = exists(conversationId, POSTS.SEQ.ge(seq));
      return Optional.of(new Page(older.posts(), lastSeq, older.more(), hasAfter));
    }
    if (range.from() == From.AROUND) {
      Slice older = older(conversationId, POSTS.SEQ.le(seq), size / 2);
      Slice newer = newer(conversationId, seq, size - size / 2);
      List<Post> posts = new ArrayList<>(older.posts());
      posts.addAll(newer.posts());
      return Optional.of(new Page(posts, lastSeq, older.more(), newer.more()));
    }
    Slice latest = older(conversationId, noCondition(), size);
    return Optional.of(new Page(latest.posts(), lastSeq, latest.more(), false));
  }

  /** 続けて並ぶ投稿（古い順）と、その先にまだあるか */
  private record Slice(List<Post> posts, boolean more) {}

  /** 条件に合うもののうち、新しいほうから {@code size} 件 */
  private Slice older(long conversationId, Condition scope, int size) {
    Slice newestFirst = slice(conversationId, scope, POSTS.SEQ.desc(), size);
    return new Slice(newestFirst.posts().reversed(), newestFirst.more());
  }

  /** この番号より後の、古いほうから {@code size} 件 */
  private Slice newer(long conversationId, long seq, int size) {
    return slice(conversationId, POSTS.SEQ.gt(seq), POSTS.SEQ.asc(), size);
  }

  /** 1件多く読み、その先があるかを知る */
  private Slice slice(long conversationId, Condition scope, SortField<Long> order, int size) {
    List<Post> rows =
        db.selectFrom(POSTS)
            .where(POSTS.CONVERSATION_ID.eq(conversationId))
            .and(LISTED)
            .and(scope)
            .orderBy(order)
            .limit(size + 1)
            .fetch(PostRepository::toPost);
    return rows.size() > size ? new Slice(rows.subList(0, size), true) : new Slice(rows, false);
  }

  private boolean exists(long conversationId, Condition scope) {
    return db.fetchExists(POSTS, POSTS.CONVERSATION_ID.eq(conversationId), LISTED, scope);
  }

  private static boolean visible(DSLContext tx, long conversationId, long userId) {
    return tx.fetchExists(
        selectOne().where(VisibleConversations.visible(val(conversationId), val(userId))));
  }

  private static Post toPost(PostsRecord row) {
    return new Post(
        row.getId(),
        row.getConversationId(),
        row.getParentId(),
        row.getAuthorId(),
        row.getSeq(),
        row.getChangeSeq(),
        row.getBody(),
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
