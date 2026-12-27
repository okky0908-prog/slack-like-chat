package com.okimoto.chat.activity.repository;

import static com.okimoto.chat.jooq.Tables.ACTIVITY_ITEMS;
import static com.okimoto.chat.jooq.Tables.POST_MENTIONS;
import static com.okimoto.chat.jooq.Tables.THREAD_MEMBERS;
import static org.jooq.impl.DSL.excluded;
import static org.jooq.impl.DSL.val;

import com.okimoto.chat.common.repository.VisibleConversations;
import com.okimoto.chat.jooq.tables.records.PostsRecord;
import java.util.Collection;
import java.util.HashSet;
import java.util.Set;
import org.jooq.DSLContext;

/**
 * 投稿に合わせて、知らせる相手の行を直す（docs/database.md 3章
 * thread_members・activity_items）。どれも、会話の行をロックした、投稿と同じトランザクションの中で呼ぶ。 返すのは、一覧か数が変わった人
 */
public final class ActivityItems {

  private static final String MENTION = "mention";
  private static final String REPLY = "reply";

  private ActivityItems() {}

  /**
   * 新しい投稿を知らせる。メンションの行（{@code post_mentions}）を足したあとに呼ぶ
   *
   * @param isDm DM の本体のメンションは、DM の未読としてだけ数えるので、知らせない（AC-F54-3）
   */
  public static Set<Long> added(DSLContext tx, long workspaceId, boolean isDm, PostsRecord post) {
    Set<Long> mentioned = mentioned(tx, isDm, post);
    Set<Long> replied = followers(tx, post);
    replied.removeAll(mentioned);
    insert(tx, workspaceId, post, MENTION, mentioned);
    insert(tx, workspaceId, post, REPLY, replied);
    replied.addAll(mentioned);
    return replied;
  }

  /** 知らせる、メンションされた人。自分は除く（AC-F51-3） */
  public static Set<Long> mentioned(DSLContext tx, boolean isDm, PostsRecord post) {
    if (isDm && post.getParentId() == null) {
      return Set.of();
    }
    return tx.select(POST_MENTIONS.USER_ID)
        .from(POST_MENTIONS)
        .where(POST_MENTIONS.POST_ID.eq(post.getId()))
        .and(POST_MENTIONS.USER_ID.ne(post.getAuthorId()))
        .fetchSet(POST_MENTIONS.USER_ID);
  }

  /**
   * 編集でメンションが変わった（AC-F37-4）。足した人だけに知らせ、消した人からは除く。消しても、関わっているスレッドの返信なら、返信として残す
   *
   * @param before 編集の前の {@link #mentioned}
   * @param after 編集のあとの {@link #mentioned}
   */
  public static Set<Long> edited(
      DSLContext tx, long workspaceId, PostsRecord post, Set<Long> before, Set<Long> after) {
    Set<Long> added = new HashSet<>(after);
    added.removeAll(before);
    Set<Long> removed = new HashSet<>(before);
    removed.removeAll(after);
    if (!removed.isEmpty()) {
      Set<Long> stillReply = followers(tx, post);
      stillReply.retainAll(removed);
      tx.update(ACTIVITY_ITEMS)
          .set(ACTIVITY_ITEMS.KIND, REPLY)
          .where(ACTIVITY_ITEMS.POST_ID.eq(post.getId()))
          .and(ACTIVITY_ITEMS.USER_ID.in(stillReply))
          .execute();
      tx.deleteFrom(ACTIVITY_ITEMS)
          .where(ACTIVITY_ITEMS.POST_ID.eq(post.getId()))
          .and(ACTIVITY_ITEMS.USER_ID.in(removed))
          .and(ACTIVITY_ITEMS.USER_ID.notIn(stillReply))
          .execute();
    }
    insert(tx, workspaceId, post, MENTION, added);
    added.addAll(removed);
    return added;
  }

  /** 投稿が消えた（AC-F54-2） */
  public static Set<Long> deleted(DSLContext tx, long postId) {
    return new HashSet<>(
        tx.deleteFrom(ACTIVITY_ITEMS)
            .where(ACTIVITY_ITEMS.POST_ID.eq(postId))
            .returning(ACTIVITY_ITEMS.USER_ID)
            .fetch(ACTIVITY_ITEMS.USER_ID));
  }

  /** 返信したので、これからの返信を知らせる相手に入れる。始めた人は元の投稿から、返信した人はこの返信から（AC-F53-3） */
  public static void follow(DSLContext tx, PostsRecord root, PostsRecord reply) {
    follow(tx, root.getId(), root.getAuthorId(), root.getSeq());
    follow(tx, root.getId(), reply.getAuthorId(), reply.getSeq());
  }

  private static void follow(DSLContext tx, long rootId, long userId, long seq) {
    tx.insertInto(
            THREAD_MEMBERS,
            THREAD_MEMBERS.ROOT_POST_ID,
            THREAD_MEMBERS.USER_ID,
            THREAD_MEMBERS.FOLLOW_FROM_SEQ)
        .values(rootId, userId, seq)
        .onConflict(THREAD_MEMBERS.ROOT_POST_ID, THREAD_MEMBERS.USER_ID)
        .doUpdate()
        .set(THREAD_MEMBERS.FOLLOW_FROM_SEQ, excluded(THREAD_MEMBERS.FOLLOW_FROM_SEQ))
        // もう入っていれば、始まりは変えない
        .where(THREAD_MEMBERS.FOLLOW_FROM_SEQ.isNull())
        .execute();
  }

  /** この返信を知らせる、スレッドに関わっている人。書いた人と、もう会話を見られない人は除く。本体の投稿なら空 */
  private static Set<Long> followers(DSLContext tx, PostsRecord post) {
    if (post.getParentId() == null) {
      return new HashSet<>();
    }
    return new HashSet<>(
        tx.select(THREAD_MEMBERS.USER_ID)
            .from(THREAD_MEMBERS)
            .where(THREAD_MEMBERS.ROOT_POST_ID.eq(post.getParentId()))
            .and(THREAD_MEMBERS.FOLLOW_FROM_SEQ.lt(post.getSeq()))
            .and(THREAD_MEMBERS.USER_ID.ne(post.getAuthorId()))
            .and(
                VisibleConversations.visible(val(post.getConversationId()), THREAD_MEMBERS.USER_ID))
            .fetch(THREAD_MEMBERS.USER_ID));
  }

  /** もう返信として知らせていれば、メンションに変えて、未読に戻す */
  private static void insert(
      DSLContext tx, long workspaceId, PostsRecord post, String kind, Collection<Long> userIds) {
    if (userIds.isEmpty()) {
      return;
    }
    var insert =
        tx.insertInto(
            ACTIVITY_ITEMS,
            ACTIVITY_ITEMS.USER_ID,
            ACTIVITY_ITEMS.POST_ID,
            ACTIVITY_ITEMS.WORKSPACE_ID,
            ACTIVITY_ITEMS.CONVERSATION_ID,
            ACTIVITY_ITEMS.KIND);
    for (long userId : userIds) {
      insert = insert.values(userId, post.getId(), workspaceId, post.getConversationId(), kind);
    }
    insert
        .onConflict(ACTIVITY_ITEMS.USER_ID, ACTIVITY_ITEMS.POST_ID)
        .doUpdate()
        .set(ACTIVITY_ITEMS.KIND, excluded(ACTIVITY_ITEMS.KIND))
        .setNull(ACTIVITY_ITEMS.READ_AT)
        .execute();
  }
}
