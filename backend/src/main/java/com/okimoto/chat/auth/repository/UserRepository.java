package com.okimoto.chat.auth.repository;

import static com.okimoto.chat.jooq.Tables.USERS;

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

  /** 自分の情報。退会した人は返さない */
  public Optional<Me> findMe(long id) {
    return db.select(USERS.ID, USERS.USERNAME, USERS.DISPLAY_NAME, USERS.STATUS_TEXT)
        .from(USERS)
        .where(USERS.ID.eq(id).and(USERS.DELETED_AT.isNull()))
        .fetchOptional(
            record -> new Me(record.value1(), record.value2(), record.value3(), record.value4()));
  }

  public record Credentials(long id, @Nullable String passwordHash) {}

  public record Me(long id, String username, String displayName, String statusText) {}
}
