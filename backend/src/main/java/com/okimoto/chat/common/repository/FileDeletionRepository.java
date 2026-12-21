package com.okimoto.chat.common.repository;

import static com.okimoto.chat.jooq.Tables.FILE_DELETIONS;

import java.util.Collection;
import java.util.List;
import org.jooq.DSLContext;
import org.springframework.stereotype.Repository;

/** S3 から消すファイルの予定表（docs/database.md 3章 file_deletions） */
@Repository
public class FileDeletionRepository {

  private final DSLContext db;

  public FileDeletionRepository(DSLContext db) {
    this.db = db;
  }

  /** 予定に入れる。同じ置き場所がすでにあれば、何もしない */
  public void add(String storageKey) {
    add(db, storageKey);
  }

  /** ほかの表を変えるトランザクションの中で、予定に入れる */
  public static void add(DSLContext tx, String storageKey) {
    tx.insertInto(FILE_DELETIONS, FILE_DELETIONS.STORAGE_KEY)
        .values(storageKey)
        .onConflictDoNothing()
        .execute();
  }

  /** 古いものから決めた数だけ、行を押さえて返す。トランザクションの中で呼ぶ。2台が同時に片付けても、同じ行を取り合わない（SKIP LOCKED） */
  public List<String> lockOldest(int limit) {
    return db.select(FILE_DELETIONS.STORAGE_KEY)
        .from(FILE_DELETIONS)
        .orderBy(FILE_DELETIONS.CREATED_AT)
        .limit(limit)
        .forUpdate()
        .skipLocked()
        .fetch(FILE_DELETIONS.STORAGE_KEY);
  }

  public void remove(Collection<String> storageKeys) {
    db.deleteFrom(FILE_DELETIONS).where(FILE_DELETIONS.STORAGE_KEY.in(storageKeys)).execute();
  }

  public boolean contains(String storageKey) {
    return db.fetchExists(FILE_DELETIONS, FILE_DELETIONS.STORAGE_KEY.eq(storageKey));
  }
}
