package com.okimoto.chat.channel.repository;

import static com.okimoto.chat.jooq.Tables.CHANNELS;
import static com.okimoto.chat.jooq.Tables.CONVERSATIONS;
import static com.okimoto.chat.jooq.Tables.CONVERSATION_MEMBERS;
import static org.jooq.impl.DSL.noCondition;
import static org.jooq.impl.DSL.notExists;
import static org.jooq.impl.DSL.selectOne;

import java.util.List;
import org.jooq.Condition;
import org.jooq.DSLContext;

/**
 * チャンネルの参加者を外す（docs/database.md 3章 conversation_members、6章）。キック・ワークスペースからの退出・退会で使う
 *
 * <p>参加者がいなくなったプライベートチャンネルは消す（AC-F22-4）。数える前に、外す人が参加しているプライベートの会話の行を、id の小さい順に {@code FOR UPDATE}
 * で押さえる。同時にほかの参加者が抜けても、どちらかが相手の確定を待ってから数えるので、0人のまま残らない
 */
public final class Participants {

  private Participants() {}

  /** ワークスペースのチャンネルから外す。呼ぶ前に、ワークスペースのメンバーの行を消しておく（参加させる側と順番を決める。6章） */
  public static void removeFromWorkspace(DSLContext tx, long workspaceId, long userId) {
    remove(tx, userId, CHANNELS.WORKSPACE_ID.eq(workspaceId));
  }

  /** すべてのチャンネルから外す（退会）。DM の参加の行は残す */
  public static void removeFromAll(DSLContext tx, long userId) {
    remove(tx, userId, noCondition());
  }

  private static void remove(DSLContext tx, long userId, Condition scope) {
    List<Long> privates =
        tx.select(CONVERSATIONS.ID)
            .from(CONVERSATIONS)
            .join(CHANNELS)
            .on(CHANNELS.CONVERSATION_ID.eq(CONVERSATIONS.ID))
            .join(CONVERSATION_MEMBERS)
            .on(CONVERSATION_MEMBERS.CONVERSATION_ID.eq(CONVERSATIONS.ID))
            .where(CONVERSATION_MEMBERS.USER_ID.eq(userId))
            .and(CHANNELS.IS_PRIVATE)
            .and(scope)
            .orderBy(CONVERSATIONS.ID)
            .forUpdate()
            .of(CONVERSATIONS)
            .fetch(CONVERSATIONS.ID);
    tx.deleteFrom(CONVERSATION_MEMBERS)
        .where(CONVERSATION_MEMBERS.USER_ID.eq(userId))
        .and(
            CONVERSATION_MEMBERS.CONVERSATION_ID.in(
                tx.select(CHANNELS.CONVERSATION_ID).from(CHANNELS).where(scope)))
        .execute();
    deleteEmpty(tx, privates);
  }

  /** 参加者のいない会話を消す。チャンネルと参加の行は、外部キーで一緒に消える。呼ぶ前に、会話の行を {@code FOR UPDATE} で押さえておく */
  static void deleteEmpty(DSLContext tx, List<Long> conversationIds) {
    if (conversationIds.isEmpty()) {
      return;
    }
    tx.deleteFrom(CONVERSATIONS)
        .where(CONVERSATIONS.ID.in(conversationIds))
        .and(
            notExists(
                selectOne()
                    .from(CONVERSATION_MEMBERS)
                    .where(CONVERSATION_MEMBERS.CONVERSATION_ID.eq(CONVERSATIONS.ID))))
        .execute();
  }
}
