package com.okimoto.chat.realtime.repository;

import static com.okimoto.chat.jooq.Tables.CONVERSATION_MEMBERS;
import static com.okimoto.chat.jooq.Tables.WORKSPACE_MEMBERS;

import com.okimoto.chat.common.repository.VisibleConversations;
import java.util.Collection;
import java.util.Set;
import org.jooq.DSLContext;
import org.springframework.stereotype.Repository;

/** 知らせを配る直前に、今の宛先を DB で確かめる（docs/redis.md 7章）。候補は、このサーバーにつながっている人だけにする（ほかのサーバーの人は、そちらが配る） */
@Repository
public class AudienceRepository {

  private final DSLContext db;

  public AudienceRepository(DSLContext db) {
    this.db = db;
  }

  /** 候補のうち、この会話を今見られる人 */
  public Set<Long> viewers(long conversationId, Collection<Long> candidates) {
    return db.select(CONVERSATION_MEMBERS.USER_ID)
        .from(CONVERSATION_MEMBERS)
        .where(CONVERSATION_MEMBERS.CONVERSATION_ID.eq(conversationId))
        .and(CONVERSATION_MEMBERS.USER_ID.in(candidates))
        .and(
            VisibleConversations.visible(
                CONVERSATION_MEMBERS.CONVERSATION_ID, CONVERSATION_MEMBERS.USER_ID))
        .fetchSet(CONVERSATION_MEMBERS.USER_ID);
  }

  /** 候補のうち、このワークスペースの今のメンバー */
  public Set<Long> members(long workspaceId, Collection<Long> candidates) {
    return db.select(WORKSPACE_MEMBERS.USER_ID)
        .from(WORKSPACE_MEMBERS)
        .where(WORKSPACE_MEMBERS.WORKSPACE_ID.eq(workspaceId))
        .and(WORKSPACE_MEMBERS.USER_ID.in(candidates))
        .fetchSet(WORKSPACE_MEMBERS.USER_ID);
  }
}
