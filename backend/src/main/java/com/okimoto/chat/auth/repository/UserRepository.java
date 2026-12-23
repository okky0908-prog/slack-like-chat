package com.okimoto.chat.auth.repository;

import static com.okimoto.chat.jooq.Tables.USERS;
import static org.jooq.impl.DSL.currentOffsetDateTime;

import com.okimoto.chat.common.repository.FileDeletionRepository;
import com.okimoto.chat.workspace.repository.WorkspaceRepository;
import java.util.Optional;
import org.jooq.DSLContext;
import org.jspecify.annotations.Nullable;
import org.springframework.stereotype.Repository;

/** 人の表（docs/database.md 3章 users） */
@Repository
public class UserRepository {

  private final DSLContext db;

  public UserRepository(DSLContext db) {
    this.db = db;
  }

  /**
   * 人を足す。ユーザーID は小文字にしてから渡す。表示名の初めの値は、ユーザーID と同じ
   *
   * @return 足した人の ID。ユーザーID が使われていれば（退会した人を含む）空
   */
  public Optional<Long> insert(String username, String passwordHash) {
    // 同時に登録しても、一意の制約で1件だけになる。ぶつかった方は何も足さずに空を返す
    return db.insertInto(USERS, USERS.USERNAME, USERS.PASSWORD_HASH, USERS.DISPLAY_NAME)
        .values(username, passwordHash, username)
        .onConflict(USERS.USERNAME)
        .doNothing()
        .returning(USERS.ID)
        .fetchOptional(USERS.ID);
  }

  /** ログインの確かめに使う、人の ID とパスワードのハッシュ。退会した人はハッシュが null */
  public Optional<Credentials> findCredentials(String username) {
    return db.select(USERS.ID, USERS.PASSWORD_HASH)
        .from(USERS)
        .where(USERS.USERNAME.eq(username))
        .fetchOptional(record -> new Credentials(record.value1(), record.value2()));
  }

  /** パスワードの変更・退会の確かめに使う、ユーザーID とパスワードのハッシュ。退会した人・いない人は空 */
  public Optional<Account> findAccount(long id) {
    return db.select(USERS.USERNAME, USERS.PASSWORD_HASH)
        .from(USERS)
        .where(USERS.ID.eq(id).and(USERS.DELETED_AT.isNull()))
        .fetchOptional(record -> new Account(record.value1(), record.value2()));
  }

  /**
   * パスワードを変える
   *
   * @return 変えたか。退会した人・いない人なら false
   */
  public boolean updatePassword(long id, String passwordHash) {
    return db.update(USERS)
            .set(USERS.PASSWORD_HASH, passwordHash)
            .where(USERS.ID.eq(id).and(USERS.DELETED_AT.isNull()))
            .execute()
        == 1;
  }

  /** 退会の結果 */
  public enum Withdrawal {
    WITHDRAWN,
    /** すでに退会した人・いない人 */
    NOT_FOUND,
    /** オーナーのワークスペースがある。何も変えない（AC-F04-4） */
    OWNER_OF_WORKSPACE
  }

  /**
   * 退会する（docs/database.md 3章）。行は残し、パスワードとプロフィールを消す。表示名は空にできない（1文字以上）ので、初めの値（ユーザーID）に戻す。
   * アバターのファイルは、同じトランザクションで S3 から消す予定表に入れる。すべてのワークスペースとチャンネルから抜ける（AC-F04-5）
   *
   * <p>人の行を {@code FOR UPDATE} で押さえてから、オーナーのワークスペースを確かめる。同時のワークスペースの作成は、同じ行を {@code FOR SHARE}
   * で押さえるので、どちらかが先に確定する。参加しているワークスペースの行も {@code FOR SHARE}
   * で押さえるので、同時の譲渡が先なら、その確定を待ってオーナーになったことが分かる（AC-F16-5）
   */
  public Withdrawal withdraw(long id) {
    return db.transactionResult(configuration -> {
      DSLContext tx = configuration.dsl();
      var current =
          tx.select(USERS.AVATAR_KEY)
              .from(USERS)
              .where(USERS.ID.eq(id).and(USERS.DELETED_AT.isNull()))
              .forUpdate()
              .fetchOptional();
      if (current.isEmpty()) {
        return Withdrawal.NOT_FOUND;
      }
      WorkspaceRepository.lockJoined(tx, id);
      if (!WorkspaceRepository.ownedBy(tx, id).isEmpty()) {
        return Withdrawal.OWNER_OF_WORKSPACE;
      }
      String avatarKey = current.get().value1();
      if (avatarKey != null) {
        FileDeletionRepository.add(tx, avatarKey);
      }
      WorkspaceRepository.leaveAll(tx, id);
      tx.update(USERS)
          .set(USERS.PASSWORD_HASH, (String) null)
          .set(USERS.DELETED_AT, currentOffsetDateTime())
          .set(USERS.DISPLAY_NAME, USERS.USERNAME)
          .set(USERS.STATUS_TEXT, "")
          .set(USERS.AVATAR_KEY, (String) null)
          .where(USERS.ID.eq(id))
          .execute();
      return Withdrawal.WITHDRAWN;
    });
  }

  public record Credentials(long id, @Nullable String passwordHash) {}

  /** 退会していない人のハッシュは、必ずある（表の CHECK） */
  public record Account(String username, String passwordHash) {}
}
