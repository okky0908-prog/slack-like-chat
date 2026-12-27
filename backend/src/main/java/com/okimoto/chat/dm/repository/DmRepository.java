package com.okimoto.chat.dm.repository;

import static com.okimoto.chat.jooq.Tables.CONVERSATIONS;
import static com.okimoto.chat.jooq.Tables.CONVERSATION_MEMBERS;
import static com.okimoto.chat.jooq.Tables.DMS;
import static com.okimoto.chat.jooq.Tables.USERS;
import static com.okimoto.chat.jooq.Tables.WORKSPACE_MEMBERS;
import static org.jooq.impl.DSL.exists;
import static org.jooq.impl.DSL.field;
import static org.jooq.impl.DSL.selectOne;
import static org.jooq.impl.DSL.val;
import static org.jooq.impl.DSL.when;

import com.okimoto.chat.common.repository.Unread;
import com.okimoto.chat.common.repository.VisibleConversations;
import com.okimoto.chat.dm.calc.Dm;
import com.okimoto.chat.dm.calc.SidebarDm;
import java.util.List;
import java.util.Optional;
import org.jooq.DSLContext;
import org.jooq.Field;
import org.jspecify.annotations.Nullable;
import org.springframework.stereotype.Repository;

/** DM（docs/database.md 3章 dms、6章） */
@Repository
public class DmRepository {

  private final DSLContext db;

  public DmRepository(DSLContext db) {
    this.db = db;
  }

  /** 相手が同時に始めた DM が先にできたので、作り始めた会話ごと取り消す */
  private static final class Raced extends RuntimeException {
    Raced() {
      super(null, null, false, false);
    }
  }

  /**
   * 2人の DM を返す。なければ作る（AC-F31-1）。どちらかがメンバーでなければ空
   *
   * <p>人の行 → メンバーの行の順に、それぞれ id の小さい順で {@code FOR KEY SHARE} で押さえる。同時の退会・キックが先なら、始めない。
   * 同時に2人が始めたときは、一意制約で先にできた1つにまとめる（AC-F31-2）
   */
  public Optional<Dm> open(long workspaceId, long userId, long partnerId) {
    try {
      return db.transactionResult(configuration -> {
        DSLContext tx = configuration.dsl();
        List<Long> pair = List.of(userId, partnerId);
        tx.selectOne()
            .from(USERS)
            .where(USERS.ID.in(pair))
            .orderBy(USERS.ID)
            .forKeyShare()
            .execute();
        int members =
            tx.selectOne()
                .from(WORKSPACE_MEMBERS)
                .where(WORKSPACE_MEMBERS.WORKSPACE_ID.eq(workspaceId))
                .and(WORKSPACE_MEMBERS.USER_ID.in(pair))
                .orderBy(WORKSPACE_MEMBERS.USER_ID)
                .forKeyShare()
                .execute();
        if (members != 2) {
          return Optional.empty();
        }
        Long found = existing(tx, workspaceId, userId, partnerId);
        long id = found == null ? create(tx, workspaceId, userId, partnerId) : found;
        return Optional.of(new Dm(id, workspaceId, partnerId, false));
      });
    } catch (Raced e) {
      return Optional.ofNullable(existing(db, workspaceId, userId, partnerId))
          .map(id -> new Dm(id, workspaceId, partnerId, false));
    }
  }

  private static @Nullable Long existing(
      DSLContext q, long workspaceId, long userId, long partnerId) {
    return q.select(DMS.CONVERSATION_ID)
        .from(DMS)
        .where(DMS.WORKSPACE_ID.eq(workspaceId))
        .and(DMS.USER_LOW_ID.eq(Math.min(userId, partnerId)))
        .and(DMS.USER_HIGH_ID.eq(Math.max(userId, partnerId)))
        .fetchOne(DMS.CONVERSATION_ID);
  }

  private static long create(DSLContext tx, long workspaceId, long userId, long partnerId) {
    long id =
        tx.insertInto(CONVERSATIONS, CONVERSATIONS.WORKSPACE_ID, CONVERSATIONS.KIND)
            .values(workspaceId, "dm")
            .returning(CONVERSATIONS.ID)
            .fetchSingle(CONVERSATIONS.ID);
    int inserted =
        tx.insertInto(DMS, DMS.CONVERSATION_ID, DMS.WORKSPACE_ID, DMS.USER_LOW_ID, DMS.USER_HIGH_ID)
            .values(id, workspaceId, Math.min(userId, partnerId), Math.max(userId, partnerId))
            .onConflict(DMS.WORKSPACE_ID, DMS.USER_LOW_ID, DMS.USER_HIGH_ID)
            .doNothing()
            .execute();
    if (inserted == 0) {
      throw new Raced();
    }
    // 作ったばかりで投稿はないので、参加の位置はすべて 0（今の変更番号）
    tx.insertInto(
            CONVERSATION_MEMBERS,
            CONVERSATION_MEMBERS.CONVERSATION_ID,
            CONVERSATION_MEMBERS.USER_ID,
            CONVERSATION_MEMBERS.JOINED_SEQ,
            CONVERSATION_MEMBERS.READ_SEQ,
            CONVERSATION_MEMBERS.MAX_READ_SEQ)
        .values(id, userId, 0L, 0L, 0L)
        .values(id, partnerId, 0L, 0L, 0L)
        .execute();
    return id;
  }

  /** {@code viewerId} から見た相手 */
  private static Field<Long> partner(long viewerId) {
    return when(DMS.USER_LOW_ID.eq(viewerId), DMS.USER_HIGH_ID).otherwise(DMS.USER_LOW_ID);
  }

  /** {@code viewerId} が見られる DM（2人のどちらかで、ワークスペースのメンバー） */
  public Optional<Dm> find(long conversationId, long viewerId) {
    Field<Long> partner = partner(viewerId);
    Field<Boolean> partnerIsMember =
        field(
            exists(
                selectOne()
                    .from(WORKSPACE_MEMBERS)
                    .where(WORKSPACE_MEMBERS.WORKSPACE_ID.eq(DMS.WORKSPACE_ID))
                    .and(WORKSPACE_MEMBERS.USER_ID.eq(partner))));
    return db.select(DMS.WORKSPACE_ID, partner, partnerIsMember)
        .from(DMS)
        .where(DMS.CONVERSATION_ID.eq(conversationId))
        .and(VisibleConversations.visible(DMS.CONVERSATION_ID, val(viewerId)))
        .fetchOptional(r -> new Dm(conversationId, r.value1(), r.value2(), !r.value3()));
  }

  /** 投稿のある DM。最後の投稿が新しい順、同じなら新しく作った順 */
  public List<SidebarDm> sidebar(long workspaceId, long viewerId) {
    return db.select(
            DMS.CONVERSATION_ID,
            partner(viewerId),
            Unread.total(CONVERSATION_MEMBERS),
            CONVERSATIONS.LAST_POST_AT,
            CONVERSATIONS.LAST_SEQ)
        .from(CONVERSATION_MEMBERS)
        .join(DMS)
        .on(DMS.CONVERSATION_ID.eq(CONVERSATION_MEMBERS.CONVERSATION_ID))
        .join(CONVERSATIONS)
        .on(CONVERSATIONS.ID.eq(DMS.CONVERSATION_ID))
        .where(CONVERSATION_MEMBERS.USER_ID.eq(viewerId))
        .and(DMS.WORKSPACE_ID.eq(workspaceId))
        .and(CONVERSATIONS.LAST_POST_AT.isNotNull())
        .orderBy(CONVERSATIONS.LAST_POST_AT.desc(), DMS.CONVERSATION_ID.desc())
        .fetch(r ->
            new SidebarDm(r.value1(), r.value2(), r.value3(), r.value4().toInstant(), r.value5()));
  }
}
