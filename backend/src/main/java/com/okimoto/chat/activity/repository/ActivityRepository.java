package com.okimoto.chat.activity.repository;

import static com.okimoto.chat.jooq.Tables.ACTIVITY_ITEMS;
import static com.okimoto.chat.jooq.Tables.CONVERSATIONS;
import static com.okimoto.chat.jooq.Tables.POSTS;
import static com.okimoto.chat.jooq.Tables.THREAD_MEMBERS;
import static org.jooq.impl.DSL.count;
import static org.jooq.impl.DSL.currentOffsetDateTime;
import static org.jooq.impl.DSL.excluded;
import static org.jooq.impl.DSL.greatest;
import static org.jooq.impl.DSL.inline;
import static org.jooq.impl.DSL.least;
import static org.jooq.impl.DSL.min;
import static org.jooq.impl.DSL.noCondition;
import static org.jooq.impl.DSL.select;
import static org.jooq.impl.DSL.val;

import com.okimoto.chat.activity.calc.ActivityItem;
import com.okimoto.chat.common.repository.Unread;
import com.okimoto.chat.common.repository.VisibleConversations;
import com.okimoto.chat.jooq.tables.records.ActivityItemsRecord;
import com.okimoto.chat.jooq.tables.records.PostsRecord;
import com.okimoto.chat.post.calc.Post;
import com.okimoto.chat.post.repository.PostRepository;
import com.okimoto.chat.workspace.calc.Membership;
import com.okimoto.chat.workspace.repository.Memberships;
import com.okimoto.chat.workspace.repository.Memberships.Lock;
import java.util.ArrayList;
import java.util.Collection;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.jooq.Condition;
import org.jooq.DSLContext;
import org.jspecify.annotations.Nullable;
import org.springframework.stereotype.Repository;

/** 「メンションと返信」の一覧・数と、スレッドの既読（docs/database.md 3章・5章） */
@Repository
public class ActivityRepository {

  private final DSLContext db;

  public ActivityRepository(DSLContext db) {
    this.db = db;
  }

  /**
   * 一覧。新しい順
   *
   * @param hasMore 続きがある
   */
  public record Listed(List<ActivityItem> items, boolean hasMore) {}

  /** ワークスペースのメンバーなら、見られる会話の分を {@code size} 件まで（F-54） */
  public Optional<Listed> list(long workspaceId, long userId, @Nullable Long olderThan, int size) {
    if (Memberships.of(db, workspaceId, userId, Lock.NONE) == Membership.NONE) {
      return Optional.empty();
    }
    // 1件多く読み、続きがあるかを知る
    var rows =
        db.select(ACTIVITY_ITEMS, POSTS)
            .from(ACTIVITY_ITEMS)
            .join(POSTS)
            .on(POSTS.ID.eq(ACTIVITY_ITEMS.POST_ID))
            .where(ACTIVITY_ITEMS.USER_ID.eq(userId))
            .and(ACTIVITY_ITEMS.WORKSPACE_ID.eq(workspaceId))
            .and(olderThan == null ? noCondition() : ACTIVITY_ITEMS.POST_ID.lt(olderThan))
            .and(VisibleConversations.visible(ACTIVITY_ITEMS.CONVERSATION_ID, val(userId)))
            .orderBy(ACTIVITY_ITEMS.POST_ID.desc())
            .limit(size + 1)
            .fetch();
    boolean hasMore = rows.size() > size;
    var shown = hasMore ? rows.subList(0, size) : rows;
    List<PostsRecord> records = shown.stream().map(r -> r.value2()).toList();
    List<Post> posts = PostRepository.toPosts(db, records);
    List<ActivityItem> items = new ArrayList<>();
    for (int i = 0; i < posts.size(); i++) {
      ActivityItemsRecord item = shown.get(i).value1();
      items.add(new ActivityItem(item.getKind(), item.getReadAt() == null, posts.get(i)));
    }
    return Optional.of(new Listed(items, hasMore));
  }

  /** ワークスペースの未読の数（100まで） */
  public int unread(long workspaceId, long userId) {
    return db.select(Unread.activityTotal(val(workspaceId), val(userId))).fetchSingle().value1();
  }

  /**
   * 知らせる数（どちらも100まで）
   *
   * @param mentionCount この会話の本体での、未読のメンションの数
   * @param total ワークスペースの、未読のメンションと返信の数
   */
  public record Counts(int mentionCount, int total) {}

  /** 人ごとの数。1件もない人は入らない */
  public Map<Long, Counts> counts(long workspaceId, long conversationId, Collection<Long> userIds) {
    return db.select(
            ACTIVITY_ITEMS.USER_ID,
            least(
                count()
                    .filterWhere(
                        ACTIVITY_ITEMS
                            .CONVERSATION_ID
                            .eq(conversationId)
                            .and(POSTS.PARENT_ID.isNull())),
                inline(Unread.LIMIT)),
            least(count(), inline(Unread.LIMIT)))
        .from(ACTIVITY_ITEMS)
        .join(POSTS)
        .on(POSTS.ID.eq(ACTIVITY_ITEMS.POST_ID))
        .where(ACTIVITY_ITEMS.USER_ID.in(userIds))
        .and(ACTIVITY_ITEMS.WORKSPACE_ID.eq(workspaceId))
        .and(ACTIVITY_ITEMS.READ_AT.isNull())
        .and(VisibleConversations.visible(ACTIVITY_ITEMS.CONVERSATION_ID, ACTIVITY_ITEMS.USER_ID))
        .groupBy(ACTIVITY_ITEMS.USER_ID)
        .fetchMap(ACTIVITY_ITEMS.USER_ID, r -> new Counts(r.value2(), r.value3()));
  }

  /** 会話の場所 */
  public record Place(long workspaceId, long conversationId) {}

  /** 1件を既読にする。変わったら、その場所を返す */
  public Optional<Place> read(long postId, long userId) {
    return db.update(ACTIVITY_ITEMS)
        .set(ACTIVITY_ITEMS.READ_AT, currentOffsetDateTime())
        .where(ACTIVITY_ITEMS.POST_ID.eq(postId))
        .and(ACTIVITY_ITEMS.USER_ID.eq(userId))
        .and(ACTIVITY_ITEMS.READ_AT.isNull())
        .and(VisibleConversations.visible(ACTIVITY_ITEMS.CONVERSATION_ID, val(userId)))
        .returning(ACTIVITY_ITEMS.WORKSPACE_ID, ACTIVITY_ITEMS.CONVERSATION_ID)
        .fetchOptional(r -> new Place(r.getWorkspaceId(), r.getConversationId()));
  }

  /**
   * スレッドを読んだ結果
   *
   * @param changed 未読の通知が既読になった
   * @param before 前に読んでいた位置
   * @param position 今回読んだ位置。前より戻っていることもある（記録は戻さない）
   */
  public record ThreadRead(Place place, boolean changed, long before, long position) {}

  /** スレッドを {@code seq} まで読んだ。位置は前に戻らず、0から会話の番号までに収める。元の投稿がない・見られないなら空 */
  public Optional<ThreadRead> readThread(long rootId, long userId, long seq) {
    return db.transactionResult(configuration -> {
      DSLContext tx = configuration.dsl();
      var found =
          tx.select(CONVERSATIONS.WORKSPACE_ID, CONVERSATIONS.ID, CONVERSATIONS.LAST_SEQ)
              .from(POSTS)
              .join(CONVERSATIONS)
              .on(CONVERSATIONS.ID.eq(POSTS.CONVERSATION_ID))
              .where(POSTS.ID.eq(rootId).and(POSTS.PARENT_ID.isNull()))
              .and(VisibleConversations.visible(CONVERSATIONS.ID, val(userId)))
              .fetchOne();
      if (found == null) {
        return Optional.empty();
      }
      long position = Math.clamp(seq, 0, found.value3());
      Long before =
          tx.select(THREAD_MEMBERS.READ_SEQ)
              .from(THREAD_MEMBERS)
              .where(THREAD_MEMBERS.ROOT_POST_ID.eq(rootId))
              .and(THREAD_MEMBERS.USER_ID.eq(userId))
              .fetchOne(THREAD_MEMBERS.READ_SEQ);
      tx.insertInto(
              THREAD_MEMBERS,
              THREAD_MEMBERS.ROOT_POST_ID,
              THREAD_MEMBERS.USER_ID,
              THREAD_MEMBERS.READ_SEQ)
          .values(rootId, userId, position)
          .onConflict(THREAD_MEMBERS.ROOT_POST_ID, THREAD_MEMBERS.USER_ID)
          .doUpdate()
          .set(
              THREAD_MEMBERS.READ_SEQ,
              greatest(THREAD_MEMBERS.READ_SEQ, excluded(THREAD_MEMBERS.READ_SEQ)))
          .execute();
      int read = markRead(tx, userId, found.value2(), POSTS.PARENT_ID.eq(rootId), position);
      return Optional.of(
          new ThreadRead(
              new Place(found.value1(), found.value2()),
              read > 0,
              before == null ? 0 : before,
              position));
    });
  }

  /**
   * 会話の中の、この番号までの未読を既読にする
   *
   * @param scope 本体か、スレッドの投稿
   * @return 既読にした数
   */
  public static int markRead(
      DSLContext tx, long userId, long conversationId, Condition scope, long seq) {
    return tx.update(ACTIVITY_ITEMS)
        .set(ACTIVITY_ITEMS.READ_AT, currentOffsetDateTime())
        .where(ACTIVITY_ITEMS.USER_ID.eq(userId))
        .and(ACTIVITY_ITEMS.CONVERSATION_ID.eq(conversationId))
        .and(ACTIVITY_ITEMS.READ_AT.isNull())
        .and(
            ACTIVITY_ITEMS.POST_ID.in(
                select(POSTS.ID)
                    .from(POSTS)
                    .where(POSTS.ID.eq(ACTIVITY_ITEMS.POST_ID))
                    .and(scope)
                    .and(POSTS.SEQ.le(seq))))
        .execute();
  }

  /**
   * 開いたときの、スレッドの読んだ位置
   *
   * @param firstUnreadSeq 知らせた返信のうち、未読の始まりの番号。なければ null
   */
  public record Position(long readSeq, @Nullable Long firstUnreadSeq) {}

  /** 見られるかは、呼ぶ側で確かめる */
  public Position position(long rootId, long userId) {
    Long readSeq =
        db.select(THREAD_MEMBERS.READ_SEQ)
            .from(THREAD_MEMBERS)
            .where(THREAD_MEMBERS.ROOT_POST_ID.eq(rootId))
            .and(THREAD_MEMBERS.USER_ID.eq(userId))
            .fetchOne(THREAD_MEMBERS.READ_SEQ);
    Long first =
        db.select(min(POSTS.SEQ))
            .from(ACTIVITY_ITEMS)
            .join(POSTS)
            .on(POSTS.ID.eq(ACTIVITY_ITEMS.POST_ID))
            .where(POSTS.PARENT_ID.eq(rootId))
            .and(ACTIVITY_ITEMS.USER_ID.eq(userId))
            .and(ACTIVITY_ITEMS.READ_AT.isNull())
            .fetchSingle()
            .value1();
    return new Position(readSeq == null ? 0 : readSeq, first);
  }
}
