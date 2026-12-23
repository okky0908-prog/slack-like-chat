package com.okimoto.chat.workspace.repository;

import static com.okimoto.chat.jooq.Tables.CHANNELS;
import static com.okimoto.chat.jooq.Tables.CONVERSATIONS;
import static com.okimoto.chat.jooq.Tables.CONVERSATION_MEMBERS;
import static com.okimoto.chat.jooq.Tables.USERS;
import static com.okimoto.chat.jooq.Tables.WORKSPACES;
import static com.okimoto.chat.jooq.Tables.WORKSPACE_INVITES;
import static com.okimoto.chat.jooq.Tables.WORKSPACE_MEMBERS;
import static org.jooq.impl.DSL.count;
import static org.jooq.impl.DSL.currentOffsetDateTime;
import static org.jooq.impl.DSL.exists;
import static org.jooq.impl.DSL.field;
import static org.jooq.impl.DSL.inline;
import static org.jooq.impl.DSL.selectOne;

import com.okimoto.chat.workspace.calc.Invite;
import com.okimoto.chat.workspace.calc.InvitePreview;
import com.okimoto.chat.workspace.calc.Membership;
import com.okimoto.chat.workspace.calc.WorkspaceSummary;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.Optional;
import org.jooq.DSLContext;
import org.jooq.impl.SQLDataType;
import org.jspecify.annotations.Nullable;
import org.springframework.stereotype.Repository;

/**
 * 招待リンクと、その承諾（docs/database.md 3章 workspace_invites、6章）
 *
 * <p>リンクを変える操作（発行し直す・無効にする）は、ワークスペースの行を {@code FOR SHARE} で押さえてオーナーかを確かめる（譲渡と順番を決める）。
 * 承諾は、人の行（退会と順番を決める）→ ワークスペースの行（{@code FOR KEY SHARE}。削除と順番を決める）→ リンクの行（発行し直す・無効にすると順番を決める）の順に押さえる
 */
@Repository
public class InviteRepository {

  private final DSLContext db;

  public InviteRepository(DSLContext db) {
    this.db = db;
  }

  /** ワークスペースでの立場。ないワークスペースは {@link Membership#NONE} */
  public Membership membership(long workspaceId, long userId) {
    return Memberships.of(db, workspaceId, userId, Memberships.Lock.NONE);
  }

  /** 今使えるリンク。期限の切れたものは、ないのと同じ */
  public Optional<Invite> current(long workspaceId, Instant now) {
    return db.select(WORKSPACE_INVITES.TOKEN, WORKSPACE_INVITES.EXPIRES_AT)
        .from(WORKSPACE_INVITES)
        .where(WORKSPACE_INVITES.WORKSPACE_ID.eq(workspaceId))
        .and(WORKSPACE_INVITES.EXPIRES_AT.gt(utc(now)))
        .fetchOptional(r -> new Invite(r.value1(), r.value2().toInstant()));
  }

  /**
   * オーナーなら、リンクを {@code invite} に置き換える（前のリンクは使えなくなる。AC-F11-3）
   *
   * @return 呼んだ人の立場。{@link Membership#OWNER} のときだけ置き換えた
   */
  public Membership replace(long workspaceId, long userId, Invite invite) {
    return db.transactionResult(configuration -> {
      DSLContext tx = configuration.dsl();
      Membership membership = Memberships.of(tx, workspaceId, userId, Memberships.Lock.SHARE);
      if (membership == Membership.OWNER) {
        tx.insertInto(
                WORKSPACE_INVITES,
                WORKSPACE_INVITES.WORKSPACE_ID,
                WORKSPACE_INVITES.TOKEN,
                WORKSPACE_INVITES.EXPIRES_AT)
            .values(workspaceId, invite.token(), utc(invite.expiresAt()))
            .onConflict(WORKSPACE_INVITES.WORKSPACE_ID)
            .doUpdate()
            .set(WORKSPACE_INVITES.TOKEN, invite.token())
            .set(WORKSPACE_INVITES.EXPIRES_AT, utc(invite.expiresAt()))
            .set(WORKSPACE_INVITES.CREATED_AT, currentOffsetDateTime())
            .execute();
      }
      return membership;
    });
  }

  /**
   * オーナーなら、リンクを消す（AC-F11-3）。リンクがなくても同じ
   *
   * @return 呼んだ人の立場。{@link Membership#OWNER} のときだけ消した
   */
  public Membership revoke(long workspaceId, long userId) {
    return db.transactionResult(configuration -> {
      DSLContext tx = configuration.dsl();
      Membership membership = Memberships.of(tx, workspaceId, userId, Memberships.Lock.SHARE);
      if (membership == Membership.OWNER) {
        tx.deleteFrom(WORKSPACE_INVITES)
            .where(WORKSPACE_INVITES.WORKSPACE_ID.eq(workspaceId))
            .execute();
      }
      return membership;
    });
  }

  /**
   * リンクを開いた人に見せるもの（F-12）。使えないリンクは空
   *
   * @param viewerId ログインしている人。していなければ null
   */
  public Optional<InvitePreview> preview(String token, Instant now, @Nullable Long viewerId) {
    var joined =
        viewerId == null
            ? inline((Boolean) null, SQLDataType.BOOLEAN)
            : field(
                exists(
                    selectOne()
                        .from(WORKSPACE_MEMBERS)
                        .where(WORKSPACE_MEMBERS.WORKSPACE_ID.eq(WORKSPACES.ID))
                        .and(WORKSPACE_MEMBERS.USER_ID.eq(viewerId))));
    return db.select(
            WORKSPACES.ID,
            WORKSPACES.NAME,
            db.select(count())
                .from(WORKSPACE_MEMBERS)
                .where(WORKSPACE_MEMBERS.WORKSPACE_ID.eq(WORKSPACES.ID))
                .<Integer>asField(),
            joined)
        .from(WORKSPACE_INVITES)
        .join(WORKSPACES)
        .on(WORKSPACES.ID.eq(WORKSPACE_INVITES.WORKSPACE_ID))
        .where(WORKSPACE_INVITES.TOKEN.eq(token))
        .and(WORKSPACE_INVITES.EXPIRES_AT.gt(utc(now)))
        .fetchOptional(r -> new InvitePreview(r.value1(), r.value2(), r.value3(), r.value4()));
  }

  /** 承諾の結果 */
  public sealed interface Acceptance {
    /** 参加した、または参加済みだった */
    record Joined(WorkspaceSummary workspace) implements Acceptance {}

    /** リンクが使えない（期限切れ・無効・でたらめ） */
    record InvalidInvite() implements Acceptance {}

    /** 参加する人が退会した */
    record Withdrawn() implements Acceptance {}
  }

  /**
   * リンクで参加する。メンバーになり、{@code #general} に入る（AC-F12-1）。参加済みなら何もしない（AC-F12-3）
   *
   * <p>{@code #general} の読んだ位置は、今の変更番号から始める（参加より前の投稿を未読にしない）
   */
  public Acceptance accept(String token, long userId, Instant now) {
    return db.transactionResult(configuration -> {
      DSLContext tx = configuration.dsl();
      boolean active =
          tx.selectOne()
              .from(USERS)
              .where(USERS.ID.eq(userId).and(USERS.DELETED_AT.isNull()))
              .forShare()
              .fetchOptional()
              .isPresent();
      if (!active) {
        return new Acceptance.Withdrawn();
      }
      // ワークスペースの行 → リンクの行の順に押さえる（削除・キック・発行し直しと同じ順。メンバーを足すときの外部キーの確かめも
      // ワークスペースの行を押さえるので、リンクを先に押さえると、削除と互いに待ち合う）
      Optional<Long> found =
          tx.select(WORKSPACE_INVITES.WORKSPACE_ID)
              .from(WORKSPACE_INVITES)
              .where(WORKSPACE_INVITES.TOKEN.eq(token))
              .fetchOptional(WORKSPACE_INVITES.WORKSPACE_ID);
      if (found.isEmpty()) {
        return new Acceptance.InvalidInvite();
      }
      long workspaceId = found.get();
      boolean usable =
          tx.selectOne()
                  .from(WORKSPACES)
                  .where(WORKSPACES.ID.eq(workspaceId))
                  .forKeyShare()
                  .fetchOptional()
                  .isPresent()
              && tx.selectOne()
                  .from(WORKSPACE_INVITES)
                  .where(WORKSPACE_INVITES.TOKEN.eq(token))
                  .and(WORKSPACE_INVITES.EXPIRES_AT.gt(utc(now)))
                  .forShare()
                  .fetchOptional()
                  .isPresent();
      if (!usable) {
        return new Acceptance.InvalidInvite();
      }
      // 参加済みなら、メンバーと #general の参加の行は、どちらもそのまま残す（#general からは抜けられないので、両方そろっている）
      tx.insertInto(WORKSPACE_MEMBERS, WORKSPACE_MEMBERS.WORKSPACE_ID, WORKSPACE_MEMBERS.USER_ID)
          .values(workspaceId, userId)
          .onConflictDoNothing()
          .execute();
      tx.insertInto(
              CONVERSATION_MEMBERS,
              CONVERSATION_MEMBERS.CONVERSATION_ID,
              CONVERSATION_MEMBERS.USER_ID,
              CONVERSATION_MEMBERS.JOINED_SEQ,
              CONVERSATION_MEMBERS.READ_SEQ,
              CONVERSATION_MEMBERS.MAX_READ_SEQ)
          .select(
              tx.select(
                      CONVERSATIONS.ID,
                      inline(userId),
                      CONVERSATIONS.LAST_SEQ,
                      CONVERSATIONS.LAST_SEQ,
                      CONVERSATIONS.LAST_SEQ)
                  .from(CONVERSATIONS)
                  .join(CHANNELS)
                  .on(CHANNELS.CONVERSATION_ID.eq(CONVERSATIONS.ID))
                  .where(CHANNELS.WORKSPACE_ID.eq(workspaceId).and(CHANNELS.IS_GENERAL)))
          .onConflictDoNothing()
          .execute();
      return new Acceptance.Joined(WorkspaceRepository.summary(tx, workspaceId, userId));
    });
  }

  private static OffsetDateTime utc(Instant instant) {
    return instant.atOffset(ZoneOffset.UTC);
  }
}
