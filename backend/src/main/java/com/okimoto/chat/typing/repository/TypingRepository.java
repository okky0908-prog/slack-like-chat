package com.okimoto.chat.typing.repository;

import static com.okimoto.chat.jooq.Tables.CONVERSATION_MEMBERS;
import static com.okimoto.chat.jooq.Tables.POSTS;
import static org.jooq.impl.DSL.exists;
import static org.jooq.impl.DSL.noCondition;
import static org.jooq.impl.DSL.selectOne;

import com.okimoto.chat.common.repository.VisibleConversations;
import org.jooq.DSLContext;
import org.jspecify.annotations.Nullable;
import org.springframework.stereotype.Repository;

@Repository
public class TypingRepository {

  private final DSLContext db;

  public TypingRepository(DSLContext db) {
    this.db = db;
  }

  /** 参加している会話か。スレッドなら、その会話の元の投稿か */
  public boolean canType(long userId, long conversationId, @Nullable Long rootPostId) {
    return db.fetchExists(
        selectOne()
            .from(CONVERSATION_MEMBERS)
            .where(CONVERSATION_MEMBERS.CONVERSATION_ID.eq(conversationId))
            .and(CONVERSATION_MEMBERS.USER_ID.eq(userId))
            .and(
                VisibleConversations.visible(
                    CONVERSATION_MEMBERS.CONVERSATION_ID, CONVERSATION_MEMBERS.USER_ID))
            .and(
                rootPostId == null
                    ? noCondition()
                    : exists(
                        selectOne()
                            .from(POSTS)
                            .where(POSTS.ID.eq(rootPostId))
                            .and(POSTS.CONVERSATION_ID.eq(conversationId))
                            .and(POSTS.PARENT_ID.isNull()))));
  }
}
