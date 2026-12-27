package com.okimoto.chat.realtime.repository;

import static com.okimoto.chat.jooq.Tables.CHANNELS;
import static com.okimoto.chat.jooq.Tables.CONVERSATION_MEMBERS;
import static com.okimoto.chat.jooq.Tables.WORKSPACES;
import static com.okimoto.chat.jooq.Tables.WORKSPACE_MEMBERS;

import java.util.List;
import org.jooq.DSLContext;
import org.jspecify.annotations.Nullable;
import org.springframework.stereotype.Repository;

/** 人・ワークスペース・チャンネルの変化を知らせるために要るもの。消えたあとでは読めないので、変える前に読む */
@Repository
public class ChangeRepository {

  private final DSLContext db;

  public ChangeRepository(DSLContext db) {
    this.db = db;
  }

  /** ワークスペースの名前。なければ空文字（そのあとの操作が 404 になる） */
  public String workspaceName(long workspaceId) {
    String name =
        db.select(WORKSPACES.NAME)
            .from(WORKSPACES)
            .where(WORKSPACES.ID.eq(workspaceId))
            .fetchOne(WORKSPACES.NAME);
    return name == null ? "" : name;
  }

  public List<Long> members(long workspaceId) {
    return db.select(WORKSPACE_MEMBERS.USER_ID)
        .from(WORKSPACE_MEMBERS)
        .where(WORKSPACE_MEMBERS.WORKSPACE_ID.eq(workspaceId))
        .fetch(WORKSPACE_MEMBERS.USER_ID);
  }

  /** 参加しているワークスペース */
  public List<Long> workspaces(long userId) {
    return db.select(WORKSPACE_MEMBERS.WORKSPACE_ID)
        .from(WORKSPACE_MEMBERS)
        .where(WORKSPACE_MEMBERS.USER_ID.eq(userId))
        .fetch(WORKSPACE_MEMBERS.WORKSPACE_ID);
  }

  /** 同じワークスペースにいる人（本人も含む） */
  public List<Long> peers(long userId) {
    var mine = WORKSPACE_MEMBERS.as("mine");
    return db.selectDistinct(WORKSPACE_MEMBERS.USER_ID)
        .from(mine)
        .join(WORKSPACE_MEMBERS)
        .on(WORKSPACE_MEMBERS.WORKSPACE_ID.eq(mine.WORKSPACE_ID))
        .where(mine.USER_ID.eq(userId))
        .fetch(WORKSPACE_MEMBERS.USER_ID);
  }

  /** 知らせに使う、チャンネルの今の姿 */
  public record ChannelInfo(
      long workspaceId, long conversationId, String name, boolean isPrivate) {}

  /** なければ null（そのあとの操作が 404 になる） */
  public @Nullable ChannelInfo channel(long conversationId) {
    return db.select(CHANNELS.WORKSPACE_ID, CHANNELS.NAME, CHANNELS.IS_PRIVATE)
        .from(CHANNELS)
        .where(CHANNELS.CONVERSATION_ID.eq(conversationId))
        .fetchOne(r -> new ChannelInfo(r.value1(), conversationId, r.value2(), r.value3()));
  }

  public List<Long> participants(long conversationId) {
    return db.select(CONVERSATION_MEMBERS.USER_ID)
        .from(CONVERSATION_MEMBERS)
        .where(CONVERSATION_MEMBERS.CONVERSATION_ID.eq(conversationId))
        .fetch(CONVERSATION_MEMBERS.USER_ID);
  }
}
