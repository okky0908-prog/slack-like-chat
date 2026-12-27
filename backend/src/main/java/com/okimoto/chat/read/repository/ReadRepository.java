package com.okimoto.chat.read.repository;

import static com.okimoto.chat.jooq.Tables.ACTIVITY_ITEMS;
import static com.okimoto.chat.jooq.Tables.CONVERSATIONS;
import static com.okimoto.chat.jooq.Tables.CONVERSATION_MEMBERS;
import static com.okimoto.chat.jooq.Tables.POSTS;
import static org.jooq.impl.DSL.greatest;
import static org.jooq.impl.DSL.least;
import static org.jooq.impl.DSL.select;
import static org.jooq.impl.DSL.val;

import com.okimoto.chat.activity.repository.ActivityRepository;
import com.okimoto.chat.common.repository.Unread;
import com.okimoto.chat.common.repository.VisibleConversations;
import com.okimoto.chat.read.calc.ReadState;
import java.util.Optional;
import org.jooq.Condition;
import org.jooq.DSLContext;
import org.jspecify.annotations.Nullable;
import org.springframework.stereotype.Repository;

/** 読んだ位置（docs/database.md 3章 conversation_members、5章「既読の進め方」）。変えるのは本人の1行だけなので、会話の行はロックしない */
@Repository
public class ReadRepository {

  private final DSLContext db;

  public ReadRepository(DSLContext db) {
    this.db = db;
  }

  /**
   * 変えたあとの状態
   *
   * @param changed 位置が変わったか
   * @param activityChanged 「メンションと返信」の数が変わったか
   * @param before 変える前の、一番進んだ位置（{@code max_read_seq}）
   */
  public record Update(boolean changed, boolean activityChanged, long before, ReadState state) {}

  /** {@code seq} まで読んだ。前には戻らず、会話の番号を超えない。会話を見られなければ空 */
  public Optional<Update> read(long conversationId, long userId, long seq) {
    return db.transactionResult(configuration -> {
      DSLContext tx = configuration.dsl();
      Long before =
          tx.select(CONVERSATION_MEMBERS.MAX_READ_SEQ)
              .from(CONVERSATION_MEMBERS)
              .where(mine(conversationId, userId))
              .fetchOne(CONVERSATION_MEMBERS.MAX_READ_SEQ);
      if (before == null) {
        return Optional.empty();
      }
      var position = least(val(seq), CONVERSATIONS.LAST_SEQ);
      int updated =
          tx.update(CONVERSATION_MEMBERS)
              .set(CONVERSATION_MEMBERS.READ_SEQ, position)
              .set(
                  CONVERSATION_MEMBERS.MAX_READ_SEQ,
                  greatest(CONVERSATION_MEMBERS.MAX_READ_SEQ, position))
              .from(CONVERSATIONS)
              .where(CONVERSATIONS.ID.eq(CONVERSATION_MEMBERS.CONVERSATION_ID))
              .and(mine(conversationId, userId))
              .and(CONVERSATION_MEMBERS.READ_SEQ.lt(position))
              .execute();
      return state(tx, conversationId, userId, false)
          .map(state -> {
            int items =
                ActivityRepository.markRead(
                    tx, userId, conversationId, POSTS.PARENT_ID.isNull(), state.readSeq());
            return new Update(updated > 0, items > 0, before, state);
          });
    });
  }

  /** この投稿から未読に戻す。一番進んだ位置（{@code max_read_seq}）は変えない。会話を見られないか、本体の消えていない投稿でなければ空 */
  public Optional<Update> unreadFrom(long conversationId, long userId, long postId) {
    return db.transactionResult(configuration -> {
      DSLContext tx = configuration.dsl();
      Long seq =
          tx.select(POSTS.SEQ)
              .from(POSTS)
              .where(POSTS.ID.eq(postId))
              .and(POSTS.CONVERSATION_ID.eq(conversationId))
              .and(POSTS.PARENT_ID.isNull())
              .and(POSTS.DELETED_AT.isNull())
              .fetchOne(POSTS.SEQ);
      if (seq == null) {
        return Optional.empty();
      }
      tx.update(CONVERSATION_MEMBERS)
          .set(CONVERSATION_MEMBERS.READ_SEQ, seq - 1)
          .where(mine(conversationId, userId))
          .and(CONVERSATION_MEMBERS.READ_SEQ.ge(seq))
          .execute();
      // もう未読で位置が変わらなくても、ほかの画面の自動の既読を止めるために知らせる
      return state(tx, conversationId, userId, true)
          .map(state ->
              new Update(
                  true, markUnread(tx, conversationId, userId, seq) > 0, state.readSeq(), state));
    });
  }

  /** 本体の、この番号からの「メンションと返信」を、未読に戻す */
  private static int markUnread(DSLContext tx, long conversationId, long userId, long seq) {
    return tx.update(ACTIVITY_ITEMS)
        .setNull(ACTIVITY_ITEMS.READ_AT)
        .where(ACTIVITY_ITEMS.USER_ID.eq(userId))
        .and(ACTIVITY_ITEMS.CONVERSATION_ID.eq(conversationId))
        .and(ACTIVITY_ITEMS.READ_AT.isNotNull())
        .and(
            ACTIVITY_ITEMS.POST_ID.in(
                select(POSTS.ID)
                    .from(POSTS)
                    .where(POSTS.CONVERSATION_ID.eq(conversationId))
                    .and(POSTS.PARENT_ID.isNull())
                    .and(POSTS.SEQ.ge(seq))))
        .execute();
  }

  /** 見られる会話の、本人の参加の行 */
  private static Condition mine(long conversationId, long userId) {
    return CONVERSATION_MEMBERS
        .CONVERSATION_ID
        .eq(conversationId)
        .and(CONVERSATION_MEMBERS.USER_ID.eq(userId))
        .and(VisibleConversations.visible(val(conversationId), val(userId)));
  }

  /** 数と会話の番号を、1つの文で読む。分けると、間に入った投稿を画面が二重に数えるか、数え漏らす */
  private static Optional<ReadState> state(
      DSLContext tx, long conversationId, long userId, boolean rewound) {
    return tx.select(
            CONVERSATIONS.WORKSPACE_ID,
            CONVERSATION_MEMBERS.READ_SEQ,
            CONVERSATIONS.LAST_SEQ,
            Unread.total(CONVERSATION_MEMBERS))
        .from(CONVERSATION_MEMBERS)
        .join(CONVERSATIONS)
        .on(CONVERSATIONS.ID.eq(CONVERSATION_MEMBERS.CONVERSATION_ID))
        .where(mine(conversationId, userId))
        .fetchOptional(r ->
            new ReadState(r.value1(), conversationId, r.value2(), r.value3(), r.value4(), rewound));
  }

  /**
   * 開いたときの、読んだ位置
   *
   * @param firstUnreadSeq 未読の始まりの投稿の番号。未読がなければ null
   */
  public record Position(long readSeq, @Nullable Long firstUnreadSeq) {}

  /** 会話を見られなければ空 */
  public Optional<Position> position(long conversationId, long userId) {
    return db.select(CONVERSATION_MEMBERS.READ_SEQ, Unread.first(CONVERSATION_MEMBERS))
        .from(CONVERSATION_MEMBERS)
        .where(mine(conversationId, userId))
        .fetchOptional(r -> new Position(r.value1(), r.value2()));
  }
}
