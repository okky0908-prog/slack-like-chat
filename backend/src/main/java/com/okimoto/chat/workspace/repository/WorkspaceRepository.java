package com.okimoto.chat.workspace.repository;

import static com.okimoto.chat.jooq.Tables.CHANNELS;
import static com.okimoto.chat.jooq.Tables.CONVERSATIONS;
import static com.okimoto.chat.jooq.Tables.CONVERSATION_MEMBERS;
import static com.okimoto.chat.jooq.Tables.USERS;
import static com.okimoto.chat.jooq.Tables.WORKSPACES;
import static com.okimoto.chat.jooq.Tables.WORKSPACE_MEMBERS;
import static org.jooq.impl.DSL.inline;
import static org.jooq.impl.DSL.when;

import com.okimoto.chat.workspace.calc.OwnedWorkspace;
import com.okimoto.chat.workspace.calc.WorkspaceSummary;
import java.util.List;
import java.util.Optional;
import org.jooq.DSLContext;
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
      return Optional.of(new WorkspaceSummary(id, name, OWNER, general));
    });
  }

  /** 参加しているワークスペース。参加した順（同じ時刻なら作った順） */
  public List<WorkspaceSummary> listFor(long userId) {
    return db.select(
            WORKSPACES.ID,
            WORKSPACES.NAME,
            when(WORKSPACES.OWNER_ID.eq(userId), inline(OWNER)).otherwise(inline(MEMBER)),
            CHANNELS.CONVERSATION_ID)
        .from(WORKSPACE_MEMBERS)
        .join(WORKSPACES)
        .on(WORKSPACES.ID.eq(WORKSPACE_MEMBERS.WORKSPACE_ID))
        .join(CHANNELS)
        .on(CHANNELS.WORKSPACE_ID.eq(WORKSPACES.ID).and(CHANNELS.IS_GENERAL))
        .where(WORKSPACE_MEMBERS.USER_ID.eq(userId))
        .orderBy(WORKSPACE_MEMBERS.CREATED_AT, WORKSPACES.ID)
        .fetch(r -> new WorkspaceSummary(r.value1(), r.value2(), r.value3(), r.value4()));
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
   * メンバーかで決まるので、残しても見られない）
   *
   * <p>オーナーのワークスペースがあれば、確定のときに外部キーで止まる。呼ぶ前に {@link #ownedBy(DSLContext, long)} で確かめる
   */
  public static void leaveAll(DSLContext tx, long userId) {
    tx.deleteFrom(CONVERSATION_MEMBERS)
        .where(CONVERSATION_MEMBERS.USER_ID.eq(userId))
        .and(
            CONVERSATION_MEMBERS.CONVERSATION_ID.in(
                tx.select(CONVERSATIONS.ID)
                    .from(CONVERSATIONS)
                    .where(CONVERSATIONS.KIND.eq("channel"))))
        .execute();
    tx.deleteFrom(WORKSPACE_MEMBERS).where(WORKSPACE_MEMBERS.USER_ID.eq(userId)).execute();
  }
}
