package com.okimoto.chat.channel.repository;

import static com.okimoto.chat.jooq.Tables.CHANNELS;
import static com.okimoto.chat.jooq.Tables.CONVERSATIONS;
import static com.okimoto.chat.jooq.Tables.CONVERSATION_MEMBERS;
import static com.okimoto.chat.jooq.Tables.WORKSPACES;
import static com.okimoto.chat.jooq.Tables.WORKSPACE_MEMBERS;
import static org.jooq.impl.DSL.exists;
import static org.jooq.impl.DSL.field;
import static org.jooq.impl.DSL.not;
import static org.jooq.impl.DSL.selectCount;
import static org.jooq.impl.DSL.selectOne;
import static org.jooq.impl.DSL.val;

import com.okimoto.chat.channel.calc.ChannelListing;
import com.okimoto.chat.channel.calc.ChannelRules;
import com.okimoto.chat.channel.calc.SidebarChannel;
import com.okimoto.chat.channel.calc.VanishingChannel;
import com.okimoto.chat.common.repository.Unread;
import com.okimoto.chat.common.repository.VisibleConversations;
import com.okimoto.chat.jooq.tables.ConversationMembers;
import com.okimoto.chat.workspace.calc.Membership;
import com.okimoto.chat.workspace.repository.Memberships;
import com.okimoto.chat.workspace.repository.Memberships.Lock;
import java.util.List;
import java.util.Optional;
import org.jooq.Condition;
import org.jooq.DSLContext;
import org.jooq.Field;
import org.jspecify.annotations.Nullable;
import org.springframework.stereotype.Repository;

/**
 * チャンネルの作成・一覧・参加・退出とサイドバー（docs/database.md 3章 conversations・channels・conversation_members、6章）
 *
 * <p>ロックの順は、ワークスペース → そのメンバー → 会話。参加は、メンバーの行を {@code FOR KEY SHARE} で押さえる（同時のキックが先なら、参加しない）。
 * 参加・退出は、会話の行を押さえてから参加者を変える（退出は {@code FOR UPDATE}。0人になったプライベートを消すため）
 */
@Repository
public class ChannelRepository {

  private final DSLContext db;

  public ChannelRepository(DSLContext db) {
    this.db = db;
  }

  /** 作成の結果。作れたときだけ {@code channel} がある */
  public record Creation(
      Membership membership, boolean nameTaken, @Nullable ChannelListing channel) {}

  /** 同じ名前がすでにあるので、作り始めた会話ごと取り消す */
  private static final class NameTaken extends RuntimeException {
    NameTaken() {
      super(null, null, false, false);
    }
  }

  /**
   * オーナーなら、チャンネルを作って参加する（AC-F20-1）。{@code name}・{@code description} は決まりの内で、そろえたもの
   *
   * <p>ワークスペースの行を {@code FOR SHARE} で押さえてからオーナーかを確かめる（同時の譲渡と順番を決める）。同じ名前は一意制約で止める（AC-F20-3）
   */
  public Creation create(
      long workspaceId, long userId, String name, String description, boolean isPrivate) {
    try {
      return db.transactionResult(configuration -> {
        DSLContext tx = configuration.dsl();
        Membership membership = Memberships.of(tx, workspaceId, userId, Lock.SHARE);
        if (membership != Membership.OWNER) {
          return new Creation(membership, false, null);
        }
        long id =
            tx.insertInto(CONVERSATIONS, CONVERSATIONS.WORKSPACE_ID, CONVERSATIONS.KIND)
                .values(workspaceId, "channel")
                .returning(CONVERSATIONS.ID)
                .fetchSingle(CONVERSATIONS.ID);
        int inserted =
            tx.insertInto(
                    CHANNELS,
                    CHANNELS.CONVERSATION_ID,
                    CHANNELS.WORKSPACE_ID,
                    CHANNELS.NAME,
                    CHANNELS.DESCRIPTION,
                    CHANNELS.IS_PRIVATE)
                .values(id, workspaceId, name, description, isPrivate)
                .onConflict(CHANNELS.WORKSPACE_ID, CHANNELS.NAME)
                .doNothing()
                .execute();
        if (inserted == 0) {
          throw new NameTaken();
        }
        // 作ったばかりで投稿はないので、参加の位置はすべて 0（今の変更番号）
        tx.insertInto(
                CONVERSATION_MEMBERS,
                CONVERSATION_MEMBERS.CONVERSATION_ID,
                CONVERSATION_MEMBERS.USER_ID,
                CONVERSATION_MEMBERS.JOINED_SEQ,
                CONVERSATION_MEMBERS.READ_SEQ,
                CONVERSATION_MEMBERS.MAX_READ_SEQ)
            .values(id, userId, 0L, 0L, 0L)
            .execute();
        return new Creation(
            membership,
            false,
            new ChannelListing(id, name, description, isPrivate, false, 1, true));
      });
    } catch (NameTaken e) {
      return new Creation(Membership.OWNER, true, null);
    }
  }

  /** {@code viewerId} がメンバーなら、パブリックの全部と、参加しているプライベート（AC-F22-1）。{@code #general} が先頭で、あとは名前の順 */
  public Optional<List<ChannelListing>> list(long workspaceId, long viewerId) {
    if (Memberships.of(db, workspaceId, viewerId, Lock.NONE) == Membership.NONE) {
      return Optional.empty();
    }
    List<ChannelListing> rows = listings(db, viewerId, CHANNELS.WORKSPACE_ID.eq(workspaceId));
    return Optional.of(
        ChannelRules.sorted(
            rows, ChannelListing::name, ChannelListing::isGeneral, ChannelListing::conversationId));
  }

  /** {@code scope} に当たるチャンネルのうち、{@code viewerId} に見えるもの（パブリックと、参加しているプライベート）。並べ替えない */
  static List<ChannelListing> listings(DSLContext q, long viewerId, Condition scope) {
    ConversationMembers viewer = CONVERSATION_MEMBERS.as("viewer");
    ConversationMembers all = CONVERSATION_MEMBERS.as("all_members");
    Condition joined =
        exists(
            selectOne()
                .from(viewer)
                .where(viewer.CONVERSATION_ID.eq(CHANNELS.CONVERSATION_ID))
                .and(viewer.USER_ID.eq(viewerId)));
    Field<Integer> memberCount =
        selectCount()
            .from(all)
            .where(all.CONVERSATION_ID.eq(CHANNELS.CONVERSATION_ID))
            .asField("member_count");
    return q.select(
            CHANNELS.CONVERSATION_ID,
            CHANNELS.NAME,
            CHANNELS.DESCRIPTION,
            CHANNELS.IS_PRIVATE,
            CHANNELS.IS_GENERAL,
            memberCount,
            field(joined).as("joined"))
        .from(CHANNELS)
        .where(scope)
        .and(CHANNELS.IS_PRIVATE.isFalse().or(joined))
        .fetch(r ->
            new ChannelListing(
                r.value1(),
                r.value2(),
                r.value3(),
                r.value4(),
                r.value5(),
                r.value6(),
                r.value7()));
  }

  /** {@code viewerId} がメンバーなら、参加しているチャンネル（docs/api.md 3.2）。{@code #general} が先頭で、あとは名前の順 */
  public Optional<List<SidebarChannel>> sidebar(long workspaceId, long viewerId) {
    if (Memberships.of(db, workspaceId, viewerId, Lock.NONE) == Membership.NONE) {
      return Optional.empty();
    }
    List<SidebarChannel> rows =
        db.select(
                CHANNELS.CONVERSATION_ID,
                CHANNELS.NAME,
                CHANNELS.IS_PRIVATE,
                CHANNELS.IS_GENERAL,
                CONVERSATION_MEMBERS.IS_MUTED,
                field(Unread.any(CONVERSATION_MEMBERS)),
                Unread.mentions(CONVERSATION_MEMBERS),
                CONVERSATIONS.LAST_SEQ)
            .from(CHANNELS)
            .join(CONVERSATIONS)
            .on(CONVERSATIONS.ID.eq(CHANNELS.CONVERSATION_ID))
            .join(CONVERSATION_MEMBERS)
            .on(CONVERSATION_MEMBERS.CONVERSATION_ID.eq(CHANNELS.CONVERSATION_ID))
            .where(CHANNELS.WORKSPACE_ID.eq(workspaceId))
            .and(CONVERSATION_MEMBERS.USER_ID.eq(viewerId))
            .fetch(r ->
                new SidebarChannel(
                    r.value1(),
                    r.value2(),
                    r.value3(),
                    r.value4(),
                    r.value5(),
                    r.value6(),
                    r.value7(),
                    r.value8()));
    return Optional.of(
        ChannelRules.sorted(
            rows, SidebarChannel::name, SidebarChannel::isGeneral, SidebarChannel::conversationId));
  }

  /** ミュートを切り替える（F-55）。返すのはワークスペースの ID。参加しているチャンネルでなければ（DM も含む）空 */
  public Optional<Long> mute(long conversationId, long userId, boolean isMuted) {
    return db.update(CONVERSATION_MEMBERS)
        .set(CONVERSATION_MEMBERS.IS_MUTED, isMuted)
        .from(CHANNELS)
        .where(CHANNELS.CONVERSATION_ID.eq(CONVERSATION_MEMBERS.CONVERSATION_ID))
        .and(CONVERSATION_MEMBERS.CONVERSATION_ID.eq(conversationId))
        .and(CONVERSATION_MEMBERS.USER_ID.eq(userId))
        .and(VisibleConversations.visible(val(conversationId), val(userId)))
        .returningResult(CHANNELS.WORKSPACE_ID)
        .fetchOptional(CHANNELS.WORKSPACE_ID);
  }

  /** 参加・退出の結果 */
  public enum Change {
    DONE,
    /** チャンネルがない・見えない・メンバーでない・参加していない */
    NOT_FOUND,
    /** {@code #general} からは退出できない（AC-F26-2） */
    GENERAL
  }

  /** チャンネルの、変わらない列 */
  private record Channel(long workspaceId, boolean isPrivate, boolean isGeneral) {}

  private static Optional<Channel> channel(DSLContext tx, long conversationId) {
    return tx.select(CHANNELS.WORKSPACE_ID, CHANNELS.IS_PRIVATE, CHANNELS.IS_GENERAL)
        .from(CHANNELS)
        .where(CHANNELS.CONVERSATION_ID.eq(conversationId))
        .fetchOptional(r -> new Channel(r.value1(), r.value2(), r.value3()));
  }

  private static boolean isPrivate(DSLContext tx, long conversationId) {
    return tx.fetchExists(
        CHANNELS, CHANNELS.CONVERSATION_ID.eq(conversationId).and(CHANNELS.IS_PRIVATE.isTrue()));
  }

  private static boolean participates(DSLContext tx, long conversationId, long userId) {
    return tx.fetchExists(
        CONVERSATION_MEMBERS,
        CONVERSATION_MEMBERS.CONVERSATION_ID.eq(conversationId),
        CONVERSATION_MEMBERS.USER_ID.eq(userId));
  }

  /**
   * パブリックに参加する（AC-F22-2）。参加済みなら何もしない。既読の位置は、今の変更番号にする（過去の投稿は既読になる。docs/database.md 3章）
   *
   * <p>メンバーの行を {@code FOR KEY SHARE} で、会話の行を {@code FOR SHARE}
   * で押さえる。同時のキックが先なら参加せず、同時の投稿とは変更番号の順を決める
   */
  public Change join(long conversationId, long userId) {
    return db.transactionResult(configuration -> {
      DSLContext tx = configuration.dsl();
      Optional<Channel> found = channel(tx, conversationId);
      if (found.isEmpty()) {
        return Change.NOT_FOUND;
      }
      Channel channel = found.get();
      boolean member =
          tx.selectOne()
              .from(WORKSPACE_MEMBERS)
              .where(WORKSPACE_MEMBERS.WORKSPACE_ID.eq(channel.workspaceId()))
              .and(WORKSPACE_MEMBERS.USER_ID.eq(userId))
              .forKeyShare()
              .fetchOptional()
              .isPresent();
      if (!member) {
        return Change.NOT_FOUND;
      }
      Optional<Long> lastSeq =
          tx.select(CONVERSATIONS.LAST_SEQ)
              .from(CONVERSATIONS)
              .where(CONVERSATIONS.ID.eq(conversationId))
              .forShare()
              .fetchOptional(CONVERSATIONS.LAST_SEQ);
      if (lastSeq.isEmpty()) {
        return Change.NOT_FOUND;
      }
      // 公開かは、会話の行を押さえたあとに別の文で読む。同時の非公開への切替が先なら、その確定を待ってから分かる
      // （同じ文で結合して読むと、ロックを待ったあとに読み直されるのは押さえた行だけで、チャンネルの行は古いまま）
      if (isPrivate(tx, conversationId)) {
        // プライベートは招待で入る。参加していれば、何もしない
        return participates(tx, conversationId, userId) ? Change.DONE : Change.NOT_FOUND;
      }
      long seq = lastSeq.get();
      tx.insertInto(
              CONVERSATION_MEMBERS,
              CONVERSATION_MEMBERS.CONVERSATION_ID,
              CONVERSATION_MEMBERS.USER_ID,
              CONVERSATION_MEMBERS.JOINED_SEQ,
              CONVERSATION_MEMBERS.READ_SEQ,
              CONVERSATION_MEMBERS.MAX_READ_SEQ)
          .values(conversationId, userId, seq, seq, seq)
          .onConflictDoNothing()
          .execute();
      return Change.DONE;
    });
  }

  /**
   * 退出する（AC-F22-3）。プライベートで参加者がいなくなれば、チャンネルを消す（AC-F22-4）
   *
   * <p>会話の行を {@code FOR UPDATE} で押さえてから参加者を変えて数える。同時にほかの参加者が抜けても、0人のまま残らない
   */
  public Change leave(long conversationId, long userId) {
    return db.transactionResult(configuration -> {
      DSLContext tx = configuration.dsl();
      Optional<Channel> found = channel(tx, conversationId);
      if (found.isEmpty()
          || Memberships.of(tx, found.get().workspaceId(), userId, Lock.NONE) == Membership.NONE) {
        return Change.NOT_FOUND;
      }
      Channel channel = found.get();
      if (channel.isGeneral()) {
        return Change.GENERAL;
      }
      // 押さえるまでの間に消えていれば、行はない（そのあとの参加の行も、外部キーで消えている）
      tx.selectOne()
          .from(CONVERSATIONS)
          .where(CONVERSATIONS.ID.eq(conversationId))
          .forUpdate()
          .execute();
      int deleted =
          tx.deleteFrom(CONVERSATION_MEMBERS)
              .where(CONVERSATION_MEMBERS.CONVERSATION_ID.eq(conversationId))
              .and(CONVERSATION_MEMBERS.USER_ID.eq(userId))
              .execute();
      if (deleted == 0) {
        return Change.NOT_FOUND;
      }
      // プライベートかは、会話の行を押さえたあとに読む（同時の非公開への切替と順番を決める）
      Participants.deleteEmpty(tx, List.of(conversationId));
      return Change.DONE;
    });
  }

  /** 退会すると消える、自分だけが参加しているプライベートチャンネル。ワークスペースの作った順、同じなら名前の順 */
  public List<VanishingChannel> vanishingFor(long userId) {
    ConversationMembers others = CONVERSATION_MEMBERS.as("others");
    return db.select(CHANNELS.CONVERSATION_ID, CHANNELS.NAME, WORKSPACES.ID, WORKSPACES.NAME)
        .from(CONVERSATION_MEMBERS)
        .join(CHANNELS)
        .on(CHANNELS.CONVERSATION_ID.eq(CONVERSATION_MEMBERS.CONVERSATION_ID))
        .join(WORKSPACES)
        .on(WORKSPACES.ID.eq(CHANNELS.WORKSPACE_ID))
        .where(CONVERSATION_MEMBERS.USER_ID.eq(userId))
        .and(CHANNELS.IS_PRIVATE)
        .and(
            not(
                exists(
                    selectOne()
                        .from(others)
                        .where(others.CONVERSATION_ID.eq(CHANNELS.CONVERSATION_ID))
                        .and(others.USER_ID.ne(userId)))))
        .orderBy(WORKSPACES.ID, CHANNELS.NAME)
        .fetch(r -> new VanishingChannel(r.value1(), r.value2(), r.value3(), r.value4()));
  }
}
