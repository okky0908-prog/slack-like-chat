package com.okimoto.chat.attachment.repository;

import static com.okimoto.chat.jooq.Tables.ATTACHMENTS;
import static com.okimoto.chat.jooq.Tables.CONVERSATIONS;
import static com.okimoto.chat.jooq.Tables.USERS;
import static org.jooq.impl.DSL.selectOne;
import static org.jooq.impl.DSL.val;

import com.okimoto.chat.attachment.calc.Attachment;
import com.okimoto.chat.common.repository.FileDeletionRepository;
import com.okimoto.chat.common.repository.VisibleConversations;
import com.okimoto.chat.jooq.tables.records.AttachmentsRecord;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Collection;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.jooq.Condition;
import org.jooq.DSLContext;
import org.jspecify.annotations.Nullable;
import org.springframework.stereotype.Repository;

/**
 * 添付（docs/database.md 3章 attachments）。行が消えると、DB のトリガーが、ファイルを S3 から消す予定表に入れる
 *
 * <p>行をロックする順番は、人 → 会話 → 添付（docs/database.md 6章）
 */
@Repository
public class AttachmentRepository {

  private final DSLContext db;

  public AttachmentRepository(DSLContext db) {
    this.db = db;
  }

  /** これから送るファイル */
  public record NewFile(
      String kind,
      String contentType,
      String fileName,
      long byteSize,
      @Nullable Integer width,
      @Nullable Integer height,
      String storageKey) {}

  /** まだ投稿に付いていない添付 */
  public record Pending(
      Attachment attachment, String contentType, String storageKey, boolean verified) {}

  /** 参加者なら、行を作って ID を返す */
  public Optional<Long> create(long conversationId, long uploaderId, NewFile file) {
    return db.transactionResult(configuration -> {
      DSLContext tx = configuration.dsl();
      // 外部キーの確かめが押さえる行を、先に決まった順で押さえる。会話を先に押さえると、本人の同時の退会と互いに待ち合う
      tx.selectOne().from(USERS).where(USERS.ID.eq(uploaderId)).forKeyShare().execute();
      tx.selectOne()
          .from(CONVERSATIONS)
          .where(CONVERSATIONS.ID.eq(conversationId))
          .and(VisibleConversations.visible(CONVERSATIONS.ID, val(uploaderId)))
          .forKeyShare()
          .execute();
      // ロックを待つ間に、会話が消えたり外されたりしていないか。別の文で読む
      if (!tx.fetchExists(
          selectOne().where(VisibleConversations.visible(val(conversationId), val(uploaderId))))) {
        return Optional.empty();
      }
      return Optional.of(
          tx.insertInto(ATTACHMENTS)
              .set(ATTACHMENTS.UPLOADER_ID, uploaderId)
              .set(ATTACHMENTS.CONVERSATION_ID, conversationId)
              .set(ATTACHMENTS.KIND, file.kind())
              .set(ATTACHMENTS.CONTENT_TYPE, file.contentType())
              .set(ATTACHMENTS.FILE_NAME, file.fileName())
              .set(ATTACHMENTS.BYTE_SIZE, file.byteSize())
              .set(ATTACHMENTS.WIDTH, file.width())
              .set(ATTACHMENTS.HEIGHT, file.height())
              .set(ATTACHMENTS.STORAGE_KEY, file.storageKey())
              .returning(ATTACHMENTS.ID)
              .fetchSingle(ATTACHMENTS.ID));
    });
  }

  /** 自分が送った、まだ投稿していないもの */
  private static Condition pendingOf(long uploaderId) {
    return ATTACHMENTS.UPLOADER_ID.eq(uploaderId).and(ATTACHMENTS.POST_ID.isNull());
  }

  /** 会話を見られなくなっていたら、ないものとして扱う */
  public Optional<Pending> pending(long id, long uploaderId) {
    return db.selectFrom(ATTACHMENTS)
        .where(ATTACHMENTS.ID.eq(id).and(pendingOf(uploaderId)))
        .and(VisibleConversations.visible(ATTACHMENTS.CONVERSATION_ID, val(uploaderId)))
        .fetchOptional(row ->
            new Pending(
                toAttachment(row),
                row.getContentType(),
                row.getStorageKey(),
                row.getVerifiedAt() != null));
  }

  /**
   * 中身を確かめたことを残し、確かめる前のファイルを消す予定に入れる
   *
   * @return ファイルを写す間に、行が消えていたら false
   */
  public boolean verify(long id, Instant now, String uploadKey) {
    return db.transactionResult(configuration -> {
      DSLContext tx = configuration.dsl();
      int changed =
          tx.update(ATTACHMENTS)
              .set(ATTACHMENTS.VERIFIED_AT, now.atOffset(ZoneOffset.UTC))
              .where(ATTACHMENTS.ID.eq(id))
              .execute();
      FileDeletionRepository.add(tx, uploadKey);
      return changed == 1;
    });
  }

  /** 投稿する前のものを消す */
  public boolean deletePending(long id, long uploaderId) {
    return db.deleteFrom(ATTACHMENTS)
            .where(ATTACHMENTS.ID.eq(id).and(pendingOf(uploaderId)))
            .execute()
        == 1;
  }

  /** 見てよい人なら、ファイルの置き場所。投稿したものは参加者、投稿する前のものは送った人だけ（AC-F35-4） */
  public Optional<String> readableKey(long id, long viewerId) {
    return db.select(ATTACHMENTS.STORAGE_KEY)
        .from(ATTACHMENTS)
        .where(ATTACHMENTS.ID.eq(id).and(ATTACHMENTS.VERIFIED_AT.isNotNull()))
        .and(ATTACHMENTS.POST_ID.isNotNull().or(ATTACHMENTS.UPLOADER_ID.eq(viewerId)))
        .and(VisibleConversations.visible(ATTACHMENTS.CONVERSATION_ID, val(viewerId)))
        .fetchOptional(ATTACHMENTS.STORAGE_KEY);
  }

  /** {@code before} までに作られ、投稿に使われなかったものを消す。2台が同時に行っても、同じ行を取り合わない（SKIP LOCKED） */
  public int deleteUnused(Instant before, int limit) {
    return db.deleteFrom(ATTACHMENTS)
        .where(
            ATTACHMENTS.ID.in(
                db.select(ATTACHMENTS.ID)
                    .from(ATTACHMENTS)
                    .where(ATTACHMENTS.POST_ID.isNull())
                    .and(ATTACHMENTS.CREATED_AT.le(before.atOffset(ZoneOffset.UTC)))
                    .orderBy(ATTACHMENTS.CREATED_AT)
                    .limit(limit)
                    .forUpdate()
                    .skipLocked()))
        .execute();
  }

  /**
   * 投稿に、並んだ順に付ける。会話の行をロックしたあとに呼ぶ
   *
   * @return 付けられないもの（ほかの人・ほかの会話のもの、確かめていないもの、使ったもの）があれば false。呼ぶ側が取り消す
   */
  public static boolean attach(
      DSLContext tx, long postId, long conversationId, long uploaderId, List<Long> ids) {
    for (int i = 0; i < ids.size(); i++) {
      int attached =
          tx.update(ATTACHMENTS)
              .set(ATTACHMENTS.POST_ID, postId)
              .set(ATTACHMENTS.POSITION, (short) (i + 1))
              .where(ATTACHMENTS.ID.eq(ids.get(i)).and(pendingOf(uploaderId)))
              .and(ATTACHMENTS.CONVERSATION_ID.eq(conversationId))
              .and(ATTACHMENTS.VERIFIED_AT.isNotNull())
              .execute();
      if (attached == 0) {
        return false;
      }
    }
    return true;
  }

  public static void deleteOf(DSLContext tx, long postId) {
    tx.deleteFrom(ATTACHMENTS).where(ATTACHMENTS.POST_ID.eq(postId)).execute();
  }

  public static boolean existsOn(DSLContext db, long postId) {
    return db.fetchExists(ATTACHMENTS, ATTACHMENTS.POST_ID.eq(postId));
  }

  /** 投稿ごとの添付。投稿の数によらず、1回の問い合わせで読む */
  public static Map<Long, List<Attachment>> ofPosts(DSLContext db, Collection<Long> postIds) {
    return db.selectFrom(ATTACHMENTS)
        .where(ATTACHMENTS.POST_ID.in(postIds))
        .orderBy(ATTACHMENTS.POST_ID, ATTACHMENTS.POSITION)
        .fetchGroups(ATTACHMENTS.POST_ID, AttachmentRepository::toAttachment);
  }

  private static Attachment toAttachment(AttachmentsRecord row) {
    return new Attachment(
        row.getId(),
        row.getKind(),
        row.getFileName(),
        row.getByteSize(),
        row.getWidth(),
        row.getHeight());
  }
}
