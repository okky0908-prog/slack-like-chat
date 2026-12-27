package com.okimoto.chat.read.repository;

import static com.okimoto.chat.jooq.Tables.CONVERSATION_MEMBERS;
import static com.okimoto.chat.jooq.Tables.POSTS;
import static com.okimoto.chat.jooq.Tables.THREAD_MEMBERS;
import static org.jooq.impl.DSL.count;
import static org.jooq.impl.DSL.exists;
import static org.jooq.impl.DSL.selectOne;

import com.okimoto.chat.common.repository.VisibleConversations;
import java.util.Collection;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;
import org.jooq.Condition;
import org.jooq.DSLContext;
import org.jspecify.annotations.Nullable;
import org.springframework.stereotype.Repository;

/** 相手の既読（docs/database.md 5章、docs/features.md F-62）。見せてよいのは書いた人だけなので、呼ぶ側は、書いた人の投稿だけを渡す */
@Repository
public class ReadCountRepository {

  /** この投稿を読んだ人の参加の行：投稿より前から参加していて、今も見られる、書いた人でない人。返信は、スレッドを開いて読んだ人だけ */
  private static final Condition HAS_READ =
      CONVERSATION_MEMBERS
          .CONVERSATION_ID
          .eq(POSTS.CONVERSATION_ID)
          .and(CONVERSATION_MEMBERS.USER_ID.ne(POSTS.AUTHOR_ID))
          .and(CONVERSATION_MEMBERS.JOINED_SEQ.lt(POSTS.SEQ))
          .and(
              POSTS
                  .PARENT_ID
                  .isNull()
                  .and(CONVERSATION_MEMBERS.MAX_READ_SEQ.ge(POSTS.SEQ))
                  .or(
                      exists(
                          selectOne()
                              .from(THREAD_MEMBERS)
                              .where(THREAD_MEMBERS.ROOT_POST_ID.eq(POSTS.PARENT_ID))
                              .and(THREAD_MEMBERS.USER_ID.eq(CONVERSATION_MEMBERS.USER_ID))
                              .and(THREAD_MEMBERS.READ_SEQ.ge(POSTS.SEQ)))))
          .and(
              VisibleConversations.visible(
                  CONVERSATION_MEMBERS.CONVERSATION_ID, CONVERSATION_MEMBERS.USER_ID));

  private final DSLContext db;

  public ReadCountRepository(DSLContext db) {
    this.db = db;
  }

  /** 投稿ごとの、読んだ人の数。0人の投稿は入らない */
  public Map<Long, Integer> of(Collection<Long> postIds) {
    if (postIds.isEmpty()) {
      return Map.of();
    }
    return db.select(POSTS.ID, count())
        .from(POSTS)
        .join(CONVERSATION_MEMBERS)
        .on(HAS_READ)
        .where(POSTS.ID.in(postIds))
        .groupBy(POSTS.ID)
        .fetchMap(POSTS.ID, count());
  }

  /** 会話の中の、この人が書いた新しい {@code limit} 件（返信を含む）の、読んだ人の数 */
  public Map<Long, Integer> ofLatest(long conversationId, long authorId, int limit) {
    return of(
        db.select(POSTS.ID)
            .from(POSTS)
            .where(POSTS.CONVERSATION_ID.eq(conversationId))
            .and(POSTS.AUTHOR_ID.eq(authorId))
            .and(POSTS.DELETED_AT.isNull())
            .orderBy(POSTS.SEQ.desc())
            .limit(limit)
            .fetch(POSTS.ID));
  }

  /**
   * 読んだ位置が動いた範囲の、新しい {@code limit} 件の数を、書いた人ごとに。会話を見られなくなった人の分は入れない
   *
   * @param rootId スレッドなら、元の投稿。本体なら null
   * @param after この番号より後の投稿
   * @param to この番号までの投稿
   */
  public Map<Long, Map<Long, Integer>> byAuthor(
      long conversationId, @Nullable Long rootId, long after, long to, int limit) {
    Map<Long, Long> authors =
        db.select(POSTS.ID, POSTS.AUTHOR_ID)
            .from(POSTS)
            .where(POSTS.CONVERSATION_ID.eq(conversationId))
            .and(rootId == null ? POSTS.PARENT_ID.isNull() : POSTS.PARENT_ID.eq(rootId))
            .and(POSTS.SEQ.gt(after).and(POSTS.SEQ.le(to)))
            .and(POSTS.DELETED_AT.isNull())
            .and(VisibleConversations.visible(POSTS.CONVERSATION_ID, POSTS.AUTHOR_ID))
            .orderBy(POSTS.SEQ.desc())
            .limit(limit)
            .fetchMap(POSTS.ID, POSTS.AUTHOR_ID);
    return of(authors.keySet()).entrySet().stream()
        .collect(
            Collectors.groupingBy(
                e -> authors.get(e.getKey()),
                Collectors.toMap(Map.Entry::getKey, Map.Entry::getValue)));
  }

  /** この投稿を読んだ人。ID の小さい順 */
  public List<Long> readers(long postId) {
    return db.select(CONVERSATION_MEMBERS.USER_ID)
        .from(POSTS)
        .join(CONVERSATION_MEMBERS)
        .on(HAS_READ)
        .where(POSTS.ID.eq(postId))
        .orderBy(CONVERSATION_MEMBERS.USER_ID)
        .fetch(CONVERSATION_MEMBERS.USER_ID);
  }
}
