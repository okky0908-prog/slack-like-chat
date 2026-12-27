package com.okimoto.chat.workspace.repository;

import static com.okimoto.chat.jooq.Tables.CHANNELS;
import static com.okimoto.chat.jooq.Tables.CONVERSATIONS;
import static com.okimoto.chat.jooq.Tables.CONVERSATION_MEMBERS;
import static com.okimoto.chat.jooq.Tables.USERS;
import static com.okimoto.chat.jooq.Tables.WORKSPACES;
import static com.okimoto.chat.jooq.Tables.WORKSPACE_MEMBERS;
import static org.jooq.impl.DSL.exists;
import static org.jooq.impl.DSL.field;
import static org.jooq.impl.DSL.inline;
import static org.jooq.impl.DSL.selectOne;
import static org.jooq.impl.DSL.val;
import static org.jooq.impl.DSL.when;

import com.okimoto.chat.channel.repository.Participants;
import com.okimoto.chat.common.repository.Unread;
import com.okimoto.chat.workspace.calc.Membership;
import com.okimoto.chat.workspace.calc.OwnedWorkspace;
import com.okimoto.chat.workspace.calc.WorkspaceRules;
import com.okimoto.chat.workspace.calc.WorkspaceSummary;
import com.okimoto.chat.workspace.repository.Memberships.Lock;
import java.util.List;
import java.util.Optional;
import org.jooq.DSLContext;
import org.jooq.Field;
import org.jspecify.annotations.Nullable;
import org.springframework.stereotype.Repository;

/** ワークスペースとそのメンバー（docs/database.md 3章 workspaces・workspace_members） */
@Repository
public class WorkspaceRepository {

  static final String OWNER = "owner";
  static final String MEMBER = "member";

  private final DSLContext db;

  public WorkspaceRepository(DSLContext db) {
    this.db = db;
  }

  /**
   * ワークスペースを作る。作った人をオーナーとメンバーにし、{@code #general} を作って入れる（AC-F10-1・AC-F26-1）
   *
   * <p>作る人の行を {@code FOR SHARE} で押さえ、同時の退会（行を {@code FOR UPDATE} で押さえる）と順番を決める。退会した人が、 オーナーの
   * ワークスペースを残さないようにするため
   *
   * @return 作ったもの。作る人が退会していれば空
   */
  public Optional<WorkspaceSummary> create(long ownerId, String name) {
    return db.transactionResult(configuration -> {
      DSLContext tx = configuration.dsl();
      boolean active =
          tx.selectOne()
              .from(USERS)
              .where(USERS.ID.eq(ownerId).and(USERS.DELETED_AT.isNull()))
              .forShare()
              .fetchOptional()
              .isPresent();
      if (!active) {
        return Optional.empty();
      }
      // オーナーがメンバーであることは、確定のときに外部キーで確かめるので、メンバーより先に足せる
      long id =
          tx.insertInto(WORKSPACES, WORKSPACES.NAME, WORKSPACES.OWNER_ID)
              .values(name, ownerId)
              .returning(WORKSPACES.ID)
              .fetchSingle(WORKSPACES.ID);
      tx.insertInto(WORKSPACE_MEMBERS, WORKSPACE_MEMBERS.WORKSPACE_ID, WORKSPACE_MEMBERS.USER_ID)
          .values(id, ownerId)
          .execute();
      long general =
          tx.insertInto(CONVERSATIONS, CONVERSATIONS.WORKSPACE_ID, CONVERSATIONS.KIND)
              .values(id, "channel")
              .returning(CONVERSATIONS.ID)
              .fetchSingle(CONVERSATIONS.ID);
      tx.insertInto(
              CHANNELS,
              CHANNELS.CONVERSATION_ID,
              CHANNELS.WORKSPACE_ID,
              CHANNELS.NAME,
              CHANNELS.IS_GENERAL)
          .values(general, id, "general", true)
          .execute();
      // 作ったばかりで投稿はないので、参加の位置はすべて 0（今の変更番号）
      tx.insertInto(
              CONVERSATION_MEMBERS,
              CONVERSATION_MEMBERS.CONVERSATION_ID,
              CONVERSATION_MEMBERS.USER_ID,
              CONVERSATION_MEMBERS.JOINED_SEQ,
              CONVERSATION_MEMBERS.READ_SEQ,
              CONVERSATION_MEMBERS.MAX_READ_SEQ)
          .values(general, ownerId, 0L, 0L, 0L)
          .execute();
      return Optional.of(new WorkspaceSummary(id, name, OWNER, general, false));
    });
  }

  /** 参加しているワークスペース。参加した順（同じ時刻なら作った順） */
  public List<WorkspaceSummary> listFor(long userId) {
    return db.select(
            WORKSPACES.ID,
            WORKSPACES.NAME,
            when(WORKSPACES.OWNER_ID.eq(userId), inline(OWNER)).otherwise(inline(MEMBER)),
            CHANNELS.CONVERSATION_ID,
            hasUnread(userId))
        .from(WORKSPACE_MEMBERS)
        .join(WORKSPACES)
        .on(WORKSPACES.ID.eq(WORKSPACE_MEMBERS.WORKSPACE_ID))
        .join(CHANNELS)
        .on(CHANNELS.WORKSPACE_ID.eq(WORKSPACES.ID).and(CHANNELS.IS_GENERAL))
        .where(WORKSPACE_MEMBERS.USER_ID.eq(userId))
        .orderBy(WORKSPACE_MEMBERS.CREATED_AT, WORKSPACES.ID)
        .fetch(
            r -> new WorkspaceSummary(r.value1(), r.value2(), r.value3(), r.value4(), r.value5()));
  }

  /** ミュートしていない会話か、「メンションと返信」に、未読があるか（AC-F13-2・AC-F55-1・AC-F55-2） */
  private static Field<Boolean> hasUnread(long userId) {
    return field(
        exists(
                selectOne()
                    .from(CONVERSATION_MEMBERS)
                    .join(CONVERSATIONS)
                    .on(CONVERSATIONS.ID.eq(CONVERSATION_MEMBERS.CONVERSATION_ID))
                    .where(CONVERSATION_MEMBERS.USER_ID.eq(userId))
                    .and(CONVERSATION_MEMBERS.IS_MUTED.isFalse())
                    .and(CONVERSATIONS.WORKSPACE_ID.eq(WORKSPACES.ID))
                    .and(Unread.any(CONVERSATION_MEMBERS)))
            .or(Unread.anyActivity(WORKSPACES.ID, val(userId))));
  }

  /** 一覧の1件と同じ形。トランザクションの中でも使う */
  static WorkspaceSummary summary(DSLContext tx, long workspaceId, long userId) {
    return tx.select(
            WORKSPACES.ID,
            WORKSPACES.NAME,
            when(WORKSPACES.OWNER_ID.eq(userId), inline(OWNER)).otherwise(inline(MEMBER)),
            CHANNELS.CONVERSATION_ID,
            hasUnread(userId))
        .from(WORKSPACES)
        .join(CHANNELS)
        .on(CHANNELS.WORKSPACE_ID.eq(WORKSPACES.ID).and(CHANNELS.IS_GENERAL))
        .where(WORKSPACES.ID.eq(workspaceId))
        .fetchSingle(
            r -> new WorkspaceSummary(r.value1(), r.value2(), r.value3(), r.value4(), r.value5()));
  }

  /**
   * 名前の変更の結果
   *
   * @param workspace 変えたあとの一覧の1件。オーナーでなければ（変えていなければ）null
   */
  public record Renamed(Membership membership, @Nullable WorkspaceSummary workspace) {}

  /** オーナーなら、名前を変える（AC-F16-1）。{@code name} は決まりの内で、前後の空白を除いたもの */
  public Renamed rename(long workspaceId, long userId, String name) {
    return db.transactionResult(configuration -> {
      DSLContext tx = configuration.dsl();
      Membership membership = Memberships.of(tx, workspaceId, userId, Lock.NO_KEY_UPDATE);
      if (membership != Membership.OWNER) {
        return new Renamed(membership, null);
      }
      tx.update(WORKSPACES)
          .set(WORKSPACES.NAME, name)
          .where(WORKSPACES.ID.eq(workspaceId))
          .execute();
      return new Renamed(membership, summary(tx, workspaceId, userId));
    });
  }

  /** 削除の結果 */
  public enum Deletion {
    DELETED,
    /** 確認の名前が、今の名前と合わない。何も消さない */
    MISMATCH,
    CALLER_NOT_MEMBER,
    CALLER_NOT_OWNER
  }

  /** オーナーが今の名前を入れていれば、削除する（AC-F16-2）。チャンネル・招待リンク・メンバー・投稿・添付は、外部キーで一緒に消える */
  public Deletion delete(long workspaceId, long userId, String confirmation) {
    return db.transactionResult(configuration -> {
      DSLContext tx = configuration.dsl();
      switch (Memberships.of(tx, workspaceId, userId, Lock.UPDATE)) {
        case NONE -> {
          return Deletion.CALLER_NOT_MEMBER;
        }
        case MEMBER -> {
          return Deletion.CALLER_NOT_OWNER;
        }
        case OWNER -> {}
      }
      String current =
          tx.select(WORKSPACES.NAME)
              .from(WORKSPACES)
              .where(WORKSPACES.ID.eq(workspaceId))
              .fetchSingle(WORKSPACES.NAME);
      if (!WorkspaceRules.confirmsDeletion(confirmation, current)) {
        return Deletion.MISMATCH;
      }
      tx.deleteFrom(WORKSPACES).where(WORKSPACES.ID.eq(workspaceId)).execute();
      return Deletion.DELETED;
    });
  }

  /** 譲渡の結果 */
  public enum Transfer {
    TRANSFERRED,
    CALLER_NOT_MEMBER,
    CALLER_NOT_OWNER,
    /** 相手がメンバーでない（退出・退会・キックが先に確定したときも） */
    TARGET_NOT_MEMBER
  }

  /**
   * オーナーなら、{@code targetId} をオーナーにする（AC-F16-3）。元のオーナーはメンバーになる。自分を選ぶと、何も変わらない
   *
   * <p>ワークスペースの行を {@code FOR NO KEY UPDATE} で、相手のメンバーの行を {@code FOR SHARE} でロックしてから変える。退出・退会・キック
   * （ワークスペースの行を {@code FOR SHARE} でロックしてからオーナーかを確かめる）と、後から確定したほうが失敗する（AC-F16-5）
   */
  public Transfer transfer(long workspaceId, long callerId, long targetId) {
    return db.transactionResult(configuration -> {
      DSLContext tx = configuration.dsl();
      switch (Memberships.of(tx, workspaceId, callerId, Lock.NO_KEY_UPDATE)) {
        case NONE -> {
          return Transfer.CALLER_NOT_MEMBER;
        }
        case MEMBER -> {
          return Transfer.CALLER_NOT_OWNER;
        }
        case OWNER -> {}
      }
      boolean member =
          tx.selectOne()
              .from(WORKSPACE_MEMBERS)
              .where(WORKSPACE_MEMBERS.WORKSPACE_ID.eq(workspaceId))
              .and(WORKSPACE_MEMBERS.USER_ID.eq(targetId))
              .forShare()
              .fetchOptional()
              .isPresent();
      if (!member) {
        return Transfer.TARGET_NOT_MEMBER;
      }
      tx.update(WORKSPACES)
          .set(WORKSPACES.OWNER_ID, targetId)
          .where(WORKSPACES.ID.eq(workspaceId))
          .execute();
      return Transfer.TRANSFERRED;
    });
  }

  /**
   * 参加しているワークスペースの行を、すべて {@code FOR SHARE} でロックする（退会。{@link #ownedBy(DSLContext, long)} の前に呼ぶ）。
   * 同時の譲渡が先なら、その確定を待つので、オーナーになったことが分かる（AC-F16-5）
   */
  public static void lockJoined(DSLContext tx, long userId) {
    tx.select(WORKSPACES.ID)
        .from(WORKSPACES)
        .join(WORKSPACE_MEMBERS)
        .on(WORKSPACE_MEMBERS.WORKSPACE_ID.eq(WORKSPACES.ID))
        .where(WORKSPACE_MEMBERS.USER_ID.eq(userId))
        .forShare()
        .of(WORKSPACES)
        .fetch();
  }

  /** オーナーのワークスペース。作った順 */
  public List<OwnedWorkspace> ownedBy(long userId) {
    return ownedBy(db, userId);
  }

  /** オーナーのワークスペース。退会のトランザクションの中でも使う */
  public static List<OwnedWorkspace> ownedBy(DSLContext tx, long userId) {
    return tx.select(WORKSPACES.ID, WORKSPACES.NAME)
        .from(WORKSPACES)
        .where(WORKSPACES.OWNER_ID.eq(userId))
        .orderBy(WORKSPACES.ID)
        .fetch(r -> new OwnedWorkspace(r.value1(), r.value2()));
  }

  /**
   * すべてのワークスペースとチャンネルから抜ける（退会。AC-F04-5）。DM の参加の行は残す（docs/database.md 3章。見られるかは、ワークスペースの
   * メンバーかで決まるので、残しても見られない）。0人になったプライベートは消す（AC-F22-4）。メンバーの行を先に消す（キックと同じ順。docs/database.md 6章）
   *
   * <p>オーナーのワークスペースがあれば、確定のときに外部キーで止まる。呼ぶ前に {@link #lockJoined(DSLContext, long)} でロックし、 {@link
   * #ownedBy(DSLContext, long)} で確かめる
   */
  public static void leaveAll(DSLContext tx, long userId) {
    tx.deleteFrom(WORKSPACE_MEMBERS).where(WORKSPACE_MEMBERS.USER_ID.eq(userId)).execute();
    Participants.removeFromAll(tx, userId);
  }
}
