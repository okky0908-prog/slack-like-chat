package com.okimoto.chat.common.service;

import com.okimoto.chat.common.repository.FileDeletionRepository;
import com.okimoto.chat.common.repository.FileStorage;
import java.util.ArrayList;
import java.util.List;
import java.util.Objects;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;
import software.amazon.awssdk.core.exception.SdkException;

/** S3 から消す予定表を、定期的に片付ける（docs/database.md 3章 file_deletions） */
@Service
public class FileDeletions {

  private static final Logger log = LoggerFactory.getLogger(FileDeletions.class);

  /** 1回で片付ける数 */
  static final int BATCH = 100;

  private final FileDeletionRepository deletions;
  private final FileStorage storage;
  private final TransactionTemplate transactions;

  public FileDeletions(
      FileDeletionRepository deletions, FileStorage storage, TransactionTemplate transactions) {
    this.deletions = deletions;
    this.storage = storage;
    this.transactions = transactions;
  }

  @Scheduled(
      initialDelayString = "${app.storage.deletion-interval}",
      fixedDelayString = "${app.storage.deletion-interval}")
  void scheduled() {
    try {
      runOnce();
    } catch (RuntimeException e) {
      // DB に届かないなど。予定表は残るので、次の回でやり直す
      log.warn("S3 から消す予定表を片付けられなかった", e);
    }
  }

  /**
   * 古いものから {@link #BATCH} 件を S3 から消し、消せた行を外す
   *
   * @return 消せた数
   */
  public int runOnce() {
    // 中の処理はいつも数を返す（null を返すのは、中の処理が null を返したときだけ）
    Integer done =
        transactions.execute(status -> {
          List<String> keys = deletions.lockOldest(BATCH);
          List<String> deleted = new ArrayList<>();
          for (String key : keys) {
            try {
              storage.delete(key);
              deleted.add(key);
            } catch (SdkException e) {
              // 残して、次の回でやり直す
              log.warn("S3 からファイルを消せなかった（{}）", key, e);
            }
          }
          if (!deleted.isEmpty()) {
            deletions.remove(deleted);
          }
          return deleted.size();
        });
    return Objects.requireNonNull(done);
  }
}
