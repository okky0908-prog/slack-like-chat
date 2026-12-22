package com.okimoto.chat.support;

import org.jooq.DSLContext;

/**
 * テストで、ワークスペースに人を入れる。招待の承諾の API（段階1 の8本目）ができるまでは、DB に直接入れる。 承諾と同じく、ワークスペースのメンバーと {@code #general}
 * の参加者の両方にする
 */
public final class TestWorkspaces {

  private TestWorkspaces() {}

  public static void join(DSLContext db, long workspaceId, long userId) {
    db.execute(
        "INSERT INTO workspace_members (workspace_id, user_id) VALUES (?, ?)", workspaceId, userId);
    db.execute(
        """
        INSERT INTO conversation_members (conversation_id, user_id, joined_seq, read_seq, max_read_seq)
        SELECT c.id, ?, c.last_seq, c.last_seq, c.last_seq
        FROM conversations c JOIN channels ch ON ch.conversation_id = c.id
        WHERE ch.workspace_id = ? AND ch.is_general
        """,
        userId,
        workspaceId);
  }
}
