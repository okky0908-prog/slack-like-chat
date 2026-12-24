package com.okimoto.chat.channel.repository;

import static com.okimoto.chat.jooq.Tables.CHANNELS;
import static com.okimoto.chat.jooq.Tables.CONVERSATIONS;
import static com.okimoto.chat.jooq.Tables.CONVERSATION_MEMBERS;
import static com.okimoto.chat.jooq.Tables.WORKSPACES;
import static com.okimoto.chat.jooq.Tables.WORKSPACE_MEMBERS;

import com.okimoto.chat.channel.calc.ChannelListing;
import com.okimoto.chat.workspace.calc.Membership;
import com.okimoto.chat.workspace.repository.Memberships;
import com.okimoto.chat.workspace.repository.Memberships.Lock;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import org.jooq.DSLContext;
import org.jooq.Field;
import org.jspecify.annotations.Nullable;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.stereotype.Repository;

/**
 * チャンネルの編集・削除・公開の切替・招待・参加者の管理（docs/api.md 2.3、docs/features.md F-21・F-23〜F-27）
 *
 * <p>見えるか：ワークスペースのメンバーで、パブリックか参加しているプライベート。見えなければ {@link Outcome#NOT_FOUND}。オーナーの操作は、 ワークスペースの行を
 * {@code FOR SHARE} で押さえてからオーナーかを確かめる（同時の譲渡と順番を決める。docs/database.md 6章）。参加者を変える ときは、会話の行を {@code
 * FOR UPDATE} で押さえてから変える（最後の1人の退出と順番を決める）
 */
@Repository
public class ChannelAdminRepository {

  private final DSLContext db;

  public ChannelAdminRepository(DSLContext db) {
    this.db = db;
  }

  /** 操作の結果 */
  public enum Outcome {
    DONE,
    /** チャンネルがない・見えない。相手がいない */
    NOT_FOUND,
    /** 見えるが、権限がない */
    FORBIDDEN,
    /** {@code #general} にできない操作（AC-F26-2） */
    GENERAL,
    /** 同じ名前がある */
    NAME_TAKEN
  }

  /** 操作する人から見たチャンネル */
  private record Target(
      long workspaceId,
      boolean isPrivate,
      boolean isGeneral,
      Membership membership,
      boolean participates) {

    boolean visible() {
      return membership != Membership.NONE && (!isPrivate || participates);
    }

    boolean owner() {
      return membership == Membership.OWNER;
    }
  }

  private static Optional<Target> target(
      DSLContext tx, long conversationId, long userId, Lock lock) {
    var channel =
        tx.select(CHANNELS.WORKSPACE_ID, CHANNELS.IS_PRIVATE, CHANNELS.IS_GENERAL)
            .from(CHANNELS)
            .where(CHANNELS.CONVERSATION_ID.eq(conversationId))
            .fetchOptional();
    if (channel.isEmpty()) {
      return Optional.empty();
    }
    long workspaceId = channel.get().value1();
    Membership membership = Memberships.of(tx, workspaceId, userId, lock);
    return Optional.of(
        new Target(
            workspaceId,
            channel.get().value2(),
            channel.get().value3(),
            membership,
            participates(tx, conversationId, userId)));
  }

  private static boolean participates(DSLContext tx, long conversationId, long userId) {
    return tx.fetchExists(
        CONVERSATION_MEMBERS,
        CONVERSATION_MEMBERS.CONVERSATION_ID.eq(conversationId),
        CONVERSATION_MEMBERS.USER_ID.eq(userId));
  }

  /** 会話の行を {@code FOR UPDATE} で押さえる。消えていれば、今の変更番号はない */
  private static Optional<Long> lockConversation(DSLContext tx, long conversationId) {
    return tx.select(CONVERSATIONS.LAST_SEQ)
        .from(CONVERSATIONS)
        .where(CONVERSATIONS.ID.eq(conversationId))
        .forUpdate()
        .fetchOptional(CONVERSATIONS.LAST_SEQ);
  }

  /** オーナーの操作を断る理由。オーナーが操作できるのは、パブリックと参加しているプライベート（docs/api.md 2.3） */
  private static @Nullable Outcome refuseOwnerAction(Optional<Target> found) {
    if (found.isEmpty() || !found.get().visible()) {
      return Outcome.NOT_FOUND;
    }
    return found.get().owner() ? null : Outcome.FORBIDDEN;
  }

  /**
   * 編集の結果
   *
   * @param channel 変えたあとの一覧の1件。変えていなければ null
   */
  public record Edit(Outcome outcome, @Nullable ChannelListing channel) {}

  /** 名前・説明を変える（AC-F25-1）。送った（null でない）項目だけを変える。どちらも決まりの内で、そろえたもの。{@code #general} は名前を変えられない */
  public Edit edit(
      long conversationId, long userId, @Nullable String name, @Nullable String description) {
    try {
      return db.transactionResult(configuration -> {
        DSLContext tx = configuration.dsl();
        Optional<Target> found = target(tx, conversationId, userId, Lock.SHARE);
        Outcome refused = refuseOwnerAction(found);
        if (refused != null) {
          return new Edit(refused, null);
        }
        if (name != null && found.get().isGeneral()) {
          return new Edit(Outcome.GENERAL, null);
        }
        // 同時の削除が先なら、会話の行はもうない
        if (lockConversation(tx, conversationId).isEmpty()) {
          return new Edit(Outcome.NOT_FOUND, null);
        }
        Map<Field<?>, Object> changes = new HashMap<>();
        if (name != null) {
          changes.put(CHANNELS.NAME, name);
        }
        if (description != null) {
          changes.put(CHANNELS.DESCRIPTION, description);
        }
        if (!changes.isEmpty()) {
          tx.update(CHANNELS)
              .set(changes)
              .where(CHANNELS.CONVERSATION_ID.eq(conversationId))
              .execute();
        }
        return new Edit(
            Outcome.DONE,
            ChannelRepository.listings(tx, userId, CHANNELS.CONVERSATION_ID.eq(conversationId))
                .getFirst());
      });
    } catch (DuplicateKeyException e) {
      return new Edit(Outcome.NAME_TAKEN, null);
    }
  }

  /**
   * 削除する（AC-F21-3）。参加の行は外部キーで一緒に消える。投稿・添付を消すのは、それぞれを作る段階で足す
   *
   * <p>会話の行を {@code FOR UPDATE} で押さえるので、同時の招待・参加は、確定を待ってからチャンネルがないと分かる
   */
  public Outcome delete(long conversationId, long userId) {
    return db.transactionResult(configuration -> {
      DSLContext tx = configuration.dsl();
      Optional<Target> found = target(tx, conversationId, userId, Lock.SHARE);
      Outcome refused = refuseOwnerAction(found);
      if (refused != null) {
        return refused;
      }
      if (found.get().isGeneral()) {
        return Outcome.GENERAL;
      }
      // 同時の削除が先なら、会話の行はもうない
      if (lockConversation(tx, conversationId).isEmpty()) {
        return Outcome.NOT_FOUND;
      }
      tx.deleteFrom(CONVERSATIONS).where(CONVERSATIONS.ID.eq(conversationId)).execute();
      return Outcome.DONE;
    });
  }

  /**
   * 公開・非公開を切り替える（AC-F24-1・AC-F24-2）。参加しているオーナーだけ（AC-F24-3）。参加者は変わらない
   *
   * <p>会話の行を {@code FOR UPDATE} で押さえてから変える。同時の参加は、確定を待ってから公開かを読み直すので、非公開になったチャンネルには入らない
   */
  public Outcome changeVisibility(long conversationId, long userId, boolean isPrivate) {
    return db.transactionResult(configuration -> {
      DSLContext tx = configuration.dsl();
      Optional<Target> found = target(tx, conversationId, userId, Lock.SHARE);
      Outcome refused = refuseOwnerAction(found);
      if (refused != null) {
        return refused;
      }
      if (found.get().isGeneral()) {
        return Outcome.GENERAL;
      }
      if (!found.get().participates()) {
        return Outcome.FORBIDDEN;
      }
      // 参加（会話の行を FOR SHARE で押さえてから公開かを読む）と順番を決める
      if (lockConversation(tx, conversationId).isEmpty()) {
        return Outcome.NOT_FOUND;
      }
      tx.update(CHANNELS)
          .set(CHANNELS.IS_PRIVATE, isPrivate)
          .where(CHANNELS.CONVERSATION_ID.eq(conversationId))
          .execute();
      return Outcome.DONE;
    });
  }

  /**
   * 参加者の顔ぶれ
   *
   * @param ownerId ワークスペースのオーナーの ID
   * @param participantIds 参加者の ID。見られなければ空
   */
  public record Roster(Outcome outcome, long ownerId, List<Long> participantIds) {}

  /** 参加者なら、参加者の全員（AC-F27-1）。参加していないパブリックは {@link Outcome#FORBIDDEN} */
  public Roster participants(long conversationId, long userId) {
    Optional<Target> found = target(db, conversationId, userId, Lock.NONE);
    if (found.isEmpty() || !found.get().visible()) {
      return new Roster(Outcome.NOT_FOUND, 0, List.of());
    }
    if (!found.get().participates()) {
      return new Roster(Outcome.FORBIDDEN, 0, List.of());
    }
    long ownerId =
        db.select(WORKSPACES.OWNER_ID)
            .from(WORKSPACES)
            .where(WORKSPACES.ID.eq(found.get().workspaceId()))
            .fetchSingle(WORKSPACES.OWNER_ID);
    List<Long> ids =
        db.select(CONVERSATION_MEMBERS.USER_ID)
            .from(CONVERSATION_MEMBERS)
            .where(CONVERSATION_MEMBERS.CONVERSATION_ID.eq(conversationId))
            .fetch(CONVERSATION_MEMBERS.USER_ID);
    return new Roster(Outcome.DONE, ownerId, ids);
  }

  /**
   * プライベートに招待する（AC-F23-1）。参加者なら誰でもできる。参加済みの人は何もしない（AC-F23-2）。ワークスペースのメンバーでない人が1人でも
   * いれば、だれも入れない（AC-C-4）。既読の位置は、今の変更番号にする
   *
   * <p>招待される人のメンバーの行を {@code FOR KEY SHARE} で押さえ（同時のキックが先なら入れない）、そのあと会話の行を {@code FOR UPDATE}
   * で押さえてから、招待する人がまだ参加者かを確かめる（同時の最後の1人の退出が先なら、チャンネルはない）
   */
  public Outcome invite(long conversationId, long userId, Set<Long> userIds) {
    return db.transactionResult(configuration -> {
      DSLContext tx = configuration.dsl();
      Optional<Target> found = target(tx, conversationId, userId, Lock.NONE);
      if (found.isEmpty() || !found.get().visible()) {
        return Outcome.NOT_FOUND;
      }
      if (!found.get().isPrivate()) {
        return Outcome.FORBIDDEN;
      }
      Set<Long> members =
          new HashSet<>(
              tx.select(WORKSPACE_MEMBERS.USER_ID)
                  .from(WORKSPACE_MEMBERS)
                  .where(WORKSPACE_MEMBERS.WORKSPACE_ID.eq(found.get().workspaceId()))
                  .and(WORKSPACE_MEMBERS.USER_ID.in(userIds))
                  .orderBy(WORKSPACE_MEMBERS.USER_ID)
                  .forKeyShare()
                  .fetch(WORKSPACE_MEMBERS.USER_ID));
      if (!members.equals(userIds)) {
        return Outcome.NOT_FOUND;
      }
      Optional<Long> lastSeq = lockConversation(tx, conversationId);
      if (lastSeq.isEmpty() || !participates(tx, conversationId, userId)) {
        return Outcome.NOT_FOUND;
      }
      // 押さえたあとの別の文で、まだプライベートかを読み直す（同時の公開への切替が先なら、パブリックには招待しない）
      boolean stillPrivate =
          tx.fetchExists(
              CHANNELS,
              CHANNELS.CONVERSATION_ID.eq(conversationId).and(CHANNELS.IS_PRIVATE.isTrue()));
      if (!stillPrivate) {
        return Outcome.FORBIDDEN;
      }
      long seq = lastSeq.get();
      var insert =
          tx.insertInto(
              CONVERSATION_MEMBERS,
              CONVERSATION_MEMBERS.CONVERSATION_ID,
              CONVERSATION_MEMBERS.USER_ID,
              CONVERSATION_MEMBERS.JOINED_SEQ,
              CONVERSATION_MEMBERS.READ_SEQ,
              CONVERSATION_MEMBERS.MAX_READ_SEQ);
      for (long invited : userIds) {
        insert = insert.values(conversationId, invited, seq, seq, seq);
      }
      insert.onConflictDoNothing().execute();
      return Outcome.DONE;
    });
  }

  /** 参加しているオーナーが、自分のほかの参加者を外す（AC-F27-2）。外された人は、パブリックならまた参加できる */
  public Outcome remove(long conversationId, long userId, long targetId) {
    return db.transactionResult(configuration -> {
      DSLContext tx = configuration.dsl();
      Optional<Target> found = target(tx, conversationId, userId, Lock.SHARE);
      Outcome refused = refuseOwnerAction(found);
      if (refused != null) {
        return refused;
      }
      if (found.get().isGeneral()) {
        return Outcome.GENERAL;
      }
      if (!found.get().participates() || targetId == userId) {
        return Outcome.FORBIDDEN;
      }
      if (lockConversation(tx, conversationId).isEmpty()) {
        return Outcome.NOT_FOUND;
      }
      int deleted =
          tx.deleteFrom(CONVERSATION_MEMBERS)
              .where(CONVERSATION_MEMBERS.CONVERSATION_ID.eq(conversationId))
              .and(CONVERSATION_MEMBERS.USER_ID.eq(targetId))
              .execute();
      return deleted == 0 ? Outcome.NOT_FOUND : Outcome.DONE;
    });
  }
}
