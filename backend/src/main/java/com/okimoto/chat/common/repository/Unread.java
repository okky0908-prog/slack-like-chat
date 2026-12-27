package com.okimoto.chat.common.repository;

import static com.okimoto.chat.jooq.Tables.POSTS;
import static org.jooq.impl.DSL.exists;
import static org.jooq.impl.DSL.field;
import static org.jooq.impl.DSL.min;
import static org.jooq.impl.DSL.select;
import static org.jooq.impl.DSL.selectCount;
import static org.jooq.impl.DSL.selectOne;

import com.okimoto.chat.jooq.tables.ConversationMembers;
import com.okimoto.chat.jooq.tables.Posts;
import org.jooq.Condition;
import org.jooq.Field;

/** 本体の未読（docs/database.md 5章、F-50）：読んだ位置より後の、返信でない・消えていない・他人の投稿。{@code member} は参加の行 */
public final class Unread {

  /** 数の上限。画面は99を超えたら「99+」と出すので、それより先は数えない */
  private static final int LIMIT = 100;

  private static final Posts POST = POSTS.as("unread_post");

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

  /** 未読の始まりの投稿の番号。なければ null */
  public static Field<Long> first(ConversationMembers member) {
    return field(select(min(POST.SEQ)).from(POST).where(unread(member)));
  }
}
