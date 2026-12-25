package com.okimoto.chat.common.repository;

import static com.okimoto.chat.jooq.Tables.CONVERSATIONS;
import static com.okimoto.chat.jooq.Tables.CONVERSATION_MEMBERS;
import static com.okimoto.chat.jooq.Tables.WORKSPACE_MEMBERS;
import static org.jooq.impl.DSL.exists;
import static org.jooq.impl.DSL.selectOne;

import com.okimoto.chat.jooq.tables.ConversationMembers;
import com.okimoto.chat.jooq.tables.Conversations;
import com.okimoto.chat.jooq.tables.WorkspaceMembers;
import org.jooq.Condition;
import org.jooq.Field;

/**
 * 見られる会話（docs/database.md 4章）。投稿・添付・検索・通知・既読・配信は、必ずこの条件を通す。
 *
 * <ol>
 *   <li>{@code conversation_members} に、その人の行がある
 *   <li>その会話のワークスペースの {@code workspace_members} に、その人の行がある（DM の行が残っていても、キックされた人は見られない）
 * </ol>
 */
public final class VisibleConversations {

  private VisibleConversations() {}

  /** この人（{@code userId}）が、この会話（{@code conversationId}）を見られる */
  public static Condition visible(Field<Long> conversationId, Field<Long> userId) {
    ConversationMembers member = CONVERSATION_MEMBERS.as("visible_member");
    Conversations conversation = CONVERSATIONS.as("visible_conversation");
    WorkspaceMembers workspaceMember = WORKSPACE_MEMBERS.as("visible_workspace_member");
    return exists(
            selectOne()
                .from(member)
                .where(member.CONVERSATION_ID.eq(conversationId))
                .and(member.USER_ID.eq(userId)))
        .and(
            exists(
                selectOne()
                    .from(conversation)
                    .join(workspaceMember)
                    .on(workspaceMember.WORKSPACE_ID.eq(conversation.WORKSPACE_ID))
                    .where(conversation.ID.eq(conversationId))
                    .and(workspaceMember.USER_ID.eq(userId))));
  }
}
