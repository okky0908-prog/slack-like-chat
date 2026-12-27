package com.okimoto.chat.post.repository;

import static com.okimoto.chat.jooq.Tables.CONVERSATIONS;
import static com.okimoto.chat.jooq.Tables.POSTS;
import static org.jooq.impl.DSL.lower;
import static org.jooq.impl.DSL.select;
import static org.jooq.impl.DSL.val;

import com.okimoto.chat.common.repository.VisibleConversations;
import com.okimoto.chat.jooq.tables.records.PostsRecord;
import com.okimoto.chat.post.calc.Post;
import com.okimoto.chat.post.calc.SearchCondition;
import com.okimoto.chat.workspace.calc.Membership;
import com.okimoto.chat.workspace.repository.Memberships;
import com.okimoto.chat.workspace.repository.Memberships.Lock;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;
import org.jooq.Condition;
import org.jooq.DSLContext;
import org.jspecify.annotations.Nullable;
import org.springframework.stereotype.Repository;

/** 投稿の検索（docs/database.md 7章、docs/features.md F-38・F-43） */
@Repository
public class SearchRepository {

  private final DSLContext db;

  public SearchRepository(DSLContext db) {
    this.db = db;
  }

  /**
   * @param total 条件に合う投稿の、全部の数
   * @param posts 新しい順
   * @param hasMore {@code posts} より古いものが、まだある
   */
  public record Found(int total, List<Post> posts, boolean hasMore) {}

  /**
   * {@code viewerId} がワークスペースのメンバーなら、見られる会話の投稿（返信を含む）を {@code size} 件まで
   *
   * @param olderThan 続きを取るなら、前に返した最後の投稿の ID
   */
  public Optional<Found> search(
      long workspaceId,
      long viewerId,
      SearchCondition condition,
      @Nullable Long olderThan,
      int size) {
    if (Memberships.of(db, workspaceId, viewerId, Lock.NONE) == Membership.NONE) {
      return Optional.empty();
    }
    Condition matched =
        POSTS
            .DELETED_AT
            .isNull()
            .and(
                POSTS.CONVERSATION_ID.in(
                    select(CONVERSATIONS.ID)
                        .from(CONVERSATIONS)
                        .where(CONVERSATIONS.WORKSPACE_ID.eq(workspaceId))
                        .and(VisibleConversations.visible(CONVERSATIONS.ID, val(viewerId)))));
    for (String word : condition.words()) {
      // 索引（posts_search）と同じ式にする
      matched = matched.and(lower(POSTS.BODY).like(lower(val("%" + escaped(word) + "%"))));
    }
    if (condition.authorId() != null) {
      matched = matched.and(POSTS.AUTHOR_ID.eq(condition.authorId()));
    }
    if (condition.conversationId() != null) {
      matched = matched.and(POSTS.CONVERSATION_ID.eq(condition.conversationId()));
    }
    if (condition.after() != null) {
      matched = matched.and(POSTS.CREATED_AT.ge(condition.after().atOffset(ZoneOffset.UTC)));
    }
    if (condition.before() != null) {
      matched = matched.and(POSTS.CREATED_AT.lt(condition.before().atOffset(ZoneOffset.UTC)));
    }
    // 1件多く読み、その先があるかを知る
    List<PostsRecord> rows =
        db.selectFrom(POSTS)
            .where(olderThan == null ? matched : matched.and(POSTS.ID.lt(olderThan)))
            .orderBy(POSTS.ID.desc())
            .limit(size + 1)
            .fetch();
    boolean hasMore = rows.size() > size;
    return Optional.of(
        new Found(
            db.fetchCount(POSTS, matched),
            PostRepository.toPosts(db, hasMore ? rows.subList(0, size) : rows),
            hasMore));
  }

  /** {@code LIKE} の記号を、ただの文字にする */
  private static String escaped(String word) {
    return word.replaceAll("[\\\\%_]", "\\\\$0");
  }
}
