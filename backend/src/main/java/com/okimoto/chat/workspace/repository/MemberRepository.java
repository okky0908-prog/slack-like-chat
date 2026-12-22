package com.okimoto.chat.workspace.repository;

import static com.okimoto.chat.jooq.Tables.CHANNELS;
import static com.okimoto.chat.jooq.Tables.CONVERSATION_MEMBERS;
import static com.okimoto.chat.jooq.Tables.WORKSPACES;
import static com.okimoto.chat.jooq.Tables.WORKSPACE_INVITES;
import static com.okimoto.chat.jooq.Tables.WORKSPACE_MEMBERS;
import static org.jooq.impl.DSL.exists;
import static org.jooq.impl.DSL.selectOne;

import com.okimoto.chat.jooq.tables.WorkspaceMembers;
import com.okimoto.chat.workspace.calc.Membership;
import java.util.List;
import java.util.Optional;
import org.jooq.DSLContext;
import org.springframework.stereotype.Repository;

/**
 * ワークスペースのメンバーと、キック（docs/database.md 3章 workspace_members、6章）
 *
 * <p>キックは、ワークスペースの行を {@code FOR SHARE} で押さえてオーナーかを確かめ（譲渡と順番を決める）、招待リンク → メンバー → チャンネルの参加の行の順に消す。
 * リンクを先に消すのは、キックされる人の承諾（リンクの行を {@code FOR SHARE} で押さえてからメンバーの行を足す）と互いに待ち合わないようにするため
 */
@Repository
public class MemberRepository {

  private final DSLContext db;

  public MemberRepository(DSLContext db) {
    this.db = db;
  }

  /**
   * メンバーの顔ぶれ
   *
   * @param ownerId オーナーの人の ID
   * @param memberIds オーナーを含む全員の ID
   */
  public record Roster(long ownerId, List<Long> memberIds) {}

  /** {@code viewerId} がメンバーなら、そのワークスペースの顔ぶれ。メンバーでない（ワークスペースがない）なら空 */
  public Optional<Roster> roster(long workspaceId, long viewerId) {
    WorkspaceMembers viewer = WORKSPACE_MEMBERS.as("viewer");
    var rows =
        db.select(WORKSPACES.OWNER_ID, WORKSPACE_MEMBERS.USER_ID)
            .from(WORKSPACE_MEMBERS)
            .join(WORKSPACES)
            .on(WORKSPACES.ID.eq(WORKSPACE_MEMBERS.WORKSPACE_ID))
            .where(WORKSPACE_MEMBERS.WORKSPACE_ID.eq(workspaceId))
            .and(
                exists(
                    selectOne()
                        .from(viewer)
                        .where(viewer.WORKSPACE_ID.eq(workspaceId))
                        .and(viewer.USER_ID.eq(viewerId))))
            .fetch();
    // メンバーがいれば、オーナーも必ずいる（オーナーはメンバーの1人）ので、空なら見る人がメンバーでない
    if (rows.isEmpty()) {
      return Optional.empty();
    }
    return Optional.of(new Roster(rows.getFirst().value1(), rows.map(r -> r.value2())));
  }

  /** キックの結果 */
  public enum Kick {
    /** 外した */
    KICKED,
    /** キックする人がメンバーでない（ワークスペースがない） */
    CALLER_NOT_MEMBER,
    /** キックする人がオーナーでない */
    CALLER_NOT_OWNER,
    /** オーナーが自分を外そうとした */
    SELF,
    /** 相手がメンバーでない */
    TARGET_NOT_MEMBER
  }

  /** オーナーなら、{@code targetId} をワークスペースとそのチャンネルから外し、今の招待リンクを無効にする（AC-F15-1・AC-F15-4） */
  public Kick kick(long workspaceId, long callerId, long targetId) {
    return db.transactionResult(configuration -> {
      DSLContext tx = configuration.dsl();
      Membership membership = InviteRepository.membership(tx, workspaceId, callerId, true);
      switch (membership) {
        case NONE -> {
          return Kick.CALLER_NOT_MEMBER;
        }
        case MEMBER -> {
          return Kick.CALLER_NOT_OWNER;
        }
        case OWNER -> {}
      }
      if (targetId == callerId) {
        return Kick.SELF;
      }
      boolean member =
          tx.fetchExists(
              WORKSPACE_MEMBERS,
              WORKSPACE_MEMBERS.WORKSPACE_ID.eq(workspaceId),
              WORKSPACE_MEMBERS.USER_ID.eq(targetId));
      if (!member) {
        return Kick.TARGET_NOT_MEMBER;
      }
      tx.deleteFrom(WORKSPACE_INVITES)
          .where(WORKSPACE_INVITES.WORKSPACE_ID.eq(workspaceId))
          .execute();
      tx.deleteFrom(WORKSPACE_MEMBERS)
          .where(WORKSPACE_MEMBERS.WORKSPACE_ID.eq(workspaceId))
          .and(WORKSPACE_MEMBERS.USER_ID.eq(targetId))
          .execute();
      // DM の行は残す（戻ったときに、また見られるようにするため。docs/database.md 3章）
      tx.deleteFrom(CONVERSATION_MEMBERS)
          .where(CONVERSATION_MEMBERS.USER_ID.eq(targetId))
          .and(
              CONVERSATION_MEMBERS.CONVERSATION_ID.in(
                  tx.select(CHANNELS.CONVERSATION_ID)
                      .from(CHANNELS)
                      .where(CHANNELS.WORKSPACE_ID.eq(workspaceId))))
          .execute();
      return Kick.KICKED;
    });
  }
}
