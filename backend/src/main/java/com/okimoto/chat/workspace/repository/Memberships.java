package com.okimoto.chat.workspace.repository;

import static com.okimoto.chat.jooq.Tables.WORKSPACES;
import static com.okimoto.chat.jooq.Tables.WORKSPACE_MEMBERS;

import com.okimoto.chat.workspace.calc.Membership;
import java.util.Optional;
import org.jooq.DSLContext;

/**
 * ワークスペースでの立場を読む（docs/database.md 6章）
 *
 * <p>オーナーの操作は、ワークスペースの行をロックしてから立場を確かめる。譲渡（{@link Lock#NO_KEY_UPDATE}）と、退出・退会・キック・招待リンク （{@link
 * Lock#SHARE}）の順番を、この行で決める。チャンネルの作成（channel.repository）も使う
 */
public final class Memberships {

  private Memberships() {}

  /** ワークスペースの行のロック */
  public enum Lock {
    /** ロックしない（読むだけ） */
    NONE,
    /** ほかの人の譲渡・名前の変更・削除を待たせる。同じ強さどうしは待たない */
    SHARE,
    /** 行を変える（名前の変更・譲渡）。外部キーの確かめ（メンバーを足すとき）は待たせない */
    NO_KEY_UPDATE,
    /** 行を消す（削除） */
    UPDATE
  }

  /** ワークスペースでの立場。ないワークスペースは {@link Membership#NONE} */
  public static Membership of(DSLContext tx, long workspaceId, long userId, Lock lock) {
    var query =
        tx.select(WORKSPACES.OWNER_ID)
            .from(WORKSPACES)
            .join(WORKSPACE_MEMBERS)
            .on(WORKSPACE_MEMBERS.WORKSPACE_ID.eq(WORKSPACES.ID))
            .where(WORKSPACES.ID.eq(workspaceId).and(WORKSPACE_MEMBERS.USER_ID.eq(userId)));
    Optional<Long> owner =
        switch (lock) {
          case NONE -> query.fetchOptional(WORKSPACES.OWNER_ID);
          case SHARE -> query.forShare().of(WORKSPACES).fetchOptional(WORKSPACES.OWNER_ID);
          case NO_KEY_UPDATE ->
              query.forNoKeyUpdate().of(WORKSPACES).fetchOptional(WORKSPACES.OWNER_ID);
          case UPDATE -> query.forUpdate().of(WORKSPACES).fetchOptional(WORKSPACES.OWNER_ID);
        };
    return owner
        .map(id -> id == userId ? Membership.OWNER : Membership.MEMBER)
        .orElse(Membership.NONE);
  }
}
