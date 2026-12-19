package com.okimoto.chat.profile.repository;

import static com.okimoto.chat.jooq.Tables.USERS;
import static org.jooq.impl.DSL.coalesce;
import static org.jooq.impl.DSL.val;

import com.okimoto.chat.common.repository.FileDeletionRepository;
import com.okimoto.chat.profile.calc.Profile;
import java.util.Collection;
import java.util.List;
import java.util.Optional;
import org.jooq.DSLContext;
import org.jooq.Record;
import org.jooq.SelectField;
import org.jspecify.annotations.Nullable;
import org.springframework.stereotype.Repository;

/** 人の表（docs/database.md 3章 users）のうち、プロフィールの列 */
@Repository
public class ProfileRepository {

  private static final List<SelectField<?>> COLUMNS =
      List.of(
          USERS.ID,
          USERS.USERNAME,
          USERS.DISPLAY_NAME,
          USERS.STATUS_TEXT,
          USERS.AVATAR_KEY,
          USERS.DELETED_AT);

  private final DSLContext db;

  public ProfileRepository(DSLContext db) {
    this.db = db;
  }

  /** 退会した人も返す（投稿の一覧で「退会したユーザー」と出すため）。いない人は含めない */
  public List<Profile> findAll(Collection<Long> ids) {
    return db.select(COLUMNS)
        .from(USERS)
        .where(USERS.ID.in(ids))
        .fetch(ProfileRepository::toProfile);
  }

  /**
   * 送った項目（null でないもの）だけを変える
   *
   * @return 変えたあとのプロフィール。いない人・退会した人なら空
   */
  public Optional<Profile> update(
      long id, @Nullable String displayName, @Nullable String statusText) {
    return db.update(USERS)
        .set(USERS.DISPLAY_NAME, coalesce(val(displayName, USERS.DISPLAY_NAME), USERS.DISPLAY_NAME))
        .set(USERS.STATUS_TEXT, coalesce(val(statusText, USERS.STATUS_TEXT), USERS.STATUS_TEXT))
        .where(USERS.ID.eq(id).and(USERS.DELETED_AT.isNull()))
        .returning(COLUMNS)
        .fetchOptional(ProfileRepository::toProfile);
  }

  /**
   * アバターを付け替える（null で外す）。前のファイルは、同じトランザクションで S3 から消す予定表に入れる
   *
   * @return 変えたあとのプロフィール。いない人・退会した人なら空
   */
  public Optional<Profile> setAvatar(long id, @Nullable String avatarKey) {
    return db.transactionResult(configuration -> {
      DSLContext tx = configuration.dsl();
      var current =
          tx.select(USERS.AVATAR_KEY)
              .from(USERS)
              .where(USERS.ID.eq(id).and(USERS.DELETED_AT.isNull()))
              .forUpdate()
              .fetchOptional();
      if (current.isEmpty()) {
        return Optional.empty();
      }
      String previous = current.get().value1();
      if (previous != null) {
        FileDeletionRepository.add(tx, previous);
      }
      return tx.update(USERS)
          .set(USERS.AVATAR_KEY, avatarKey)
          .where(USERS.ID.eq(id))
          .returning(COLUMNS)
          .fetchOptional(ProfileRepository::toProfile);
    });
  }

  private static Profile toProfile(Record record) {
    return new Profile(
        record.get(USERS.ID),
        record.get(USERS.USERNAME),
        record.get(USERS.DISPLAY_NAME),
        record.get(USERS.STATUS_TEXT),
        record.get(USERS.AVATAR_KEY),
        record.get(USERS.DELETED_AT) != null);
  }
}
