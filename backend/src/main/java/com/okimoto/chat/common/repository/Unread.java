package com.okimoto.chat.common.repository;

import static com.okimoto.chat.jooq.Tables.ACTIVITY_ITEMS;
import static com.okimoto.chat.jooq.Tables.POSTS;
import static org.jooq.impl.DSL.exists;
import static org.jooq.impl.DSL.field;
import static org.jooq.impl.DSL.min;
import static org.jooq.impl.DSL.select;
import static org.jooq.impl.DSL.selectCount;
import static org.jooq.impl.DSL.selectOne;

import com.okimoto.chat.jooq.tables.ActivityItems;
import com.okimoto.chat.jooq.tables.ConversationMembers;
import com.okimoto.chat.jooq.tables.Posts;
import org.jooq.Condition;
import org.jooq.Field;

/** 本体の未読（docs/database.md 5章、F-50）：読んだ位置より後の、返信でない・消えていない・他人の投稿。{@code member} は参加の行 */
public final class Unread {

  /** 数の上限。画面は99を超えたら「99+」と出すので、それより先は数えない */
  public static final int LIMIT = 100;

  private static final Posts POST = POSTS.as("unread_post");
  private static final ActivityItems ITEM = ACTIVITY_ITEMS.as("unread_item");

  private Unread() {}

  private static Condition unread(ConversationMembers member) {
    return POST.CONVERSATION_ID
        .eq(member.CONVERSATION_ID)
        .and(POST.PARENT_ID.isNull())
        .and(POST.DELETED_AT.isNull())
        .and(POST.SEQ.gt(member.READ_SEQ))
        .and(POST.AUTHOR_ID.ne(member.USER_ID));
  }

  /** 未読があるか */
  public static Condition any(ConversationMembers member) {
    return exists(selectOne().from(POST).where(unread(member)));
  }

  /** 未読の数（100まで） */
  public static Field<Integer> total(ConversationMembers member) {
    return field(
        selectCount().from(selectOne().from(POST).where(unread(member)).limit(LIMIT).asTable("u")));
  }

  /** チャンネルの本体での、自分への未読のメンションの数（100まで） */
  public static Field<Integer> mentions(ConversationMembers member) {
    return field(
        selectCount()
            .from(
                selectOne()
                    .from(ITEM)
                    .join(POST)
                    .on(POST.ID.eq(ITEM.POST_ID))
                    .where(ITEM.USER_ID.eq(member.USER_ID))
                    .and(ITEM.CONVERSATION_ID.eq(member.CONVERSATION_ID))
                    .and(ITEM.READ_AT.isNull())
                    .and(POST.PARENT_ID.isNull())
                    .limit(LIMIT)
                    .asTable("m")));
  }

  /** ワークスペースの「メンションと返信」の、見られる会話の未読 */
  private static Condition activity(Field<Long> workspaceId, Field<Long> userId) {
    return ITEM.USER_ID
        .eq(userId)
        .and(ITEM.WORKSPACE_ID.eq(workspaceId))
        .and(ITEM.READ_AT.isNull())
        .and(VisibleConversations.visible(ITEM.CONVERSATION_ID, userId));
  }

  /** 「メンションと返信」に未読があるか */
  public static Condition anyActivity(Field<Long> workspaceId, Field<Long> userId) {
    return exists(selectOne().from(ITEM).where(activity(workspaceId, userId)));
  }

  /** 「メンションと返信」の未読の数（100まで） */
  public static Field<Integer> activityTotal(Field<Long> workspaceId, Field<Long> userId) {
    return field(
        selectCount()
            .from(
                selectOne()
                    .from(ITEM)
                    .where(activity(workspaceId, userId))
                    .limit(LIMIT)
                    .asTable("a")));
  }

  /** 未読の始まりの投稿の番号。なければ null */
  public static Field<Long> first(ConversationMembers member) {
    return field(select(min(POST.SEQ)).from(POST).where(unread(member)));
  }
}
