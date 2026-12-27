package com.okimoto.chat.attachment.service;

import com.okimoto.chat.attachment.calc.Attachment;
import com.okimoto.chat.attachment.calc.AttachmentRules;
import com.okimoto.chat.attachment.calc.AttachmentType;
import com.okimoto.chat.attachment.repository.AttachmentRepository;
import com.okimoto.chat.attachment.repository.AttachmentRepository.NewFile;
import com.okimoto.chat.attachment.repository.AttachmentRepository.Pending;
import com.okimoto.chat.common.calc.FieldError;
import com.okimoto.chat.common.repository.FileDeletionRepository;
import com.okimoto.chat.common.repository.FileStorage;
import com.okimoto.chat.common.repository.FileStorage.Head;
import com.okimoto.chat.common.service.ApiException;
import java.net.URI;
import java.time.Clock;
import java.time.Duration;
import java.util.List;
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;
import org.jspecify.annotations.Nullable;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import software.amazon.awssdk.core.exception.SdkException;

/** 添付を送る・確かめる・見る（docs/api.md 2.5、docs/features.md F-35） */
@Service
public class AttachmentService {

  private static final Logger log = LoggerFactory.getLogger(AttachmentService.class);

  /** 投稿に使われなかったものを残す時間（AC-F35-7） */
  static final Duration UNUSED_TTL = Duration.ofHours(24);

  /** 1回で片付ける数 */
  static final int BATCH = 100;

  private final AttachmentRepository attachments;
  private final FileStorage storage;
  private final FileDeletionRepository deletions;
  private final Clock clock;

  public AttachmentService(
      AttachmentRepository attachments,
      FileStorage storage,
      FileDeletionRepository deletions,
      Clock clock) {
    this.attachments = attachments;
    this.storage = storage;
    this.deletions = deletions;
    this.clock = clock;
  }

  /** 送る先。{@code uploadUrl} には、申告したのと同じ形式と大きさでだけ送れる */
  public record Issued(long id, URI uploadUrl) {}

  /** 送る前の申告 */
  public record Declared(
      @Nullable String fileName,
      @Nullable String contentType,
      @Nullable Long byteSize,
      @Nullable Integer width,
      @Nullable Integer height) {}

  /**
   * 送る先の URL を発行する
   *
   * @throws ApiException 決まりの外（400）。会話がない・見られない（404）
   */
  public Issued issue(long conversationId, long userId, Declared declared) {
    List<FieldError> errors =
        AttachmentRules.check(declared.fileName(), declared.contentType(), declared.byteSize());
    if (!errors.isEmpty()) {
      throw ApiException.validation(errors);
    }
    AttachmentType type = Objects.requireNonNull(AttachmentType.of(declared.contentType()));
    long size = Objects.requireNonNull(declared.byteSize());
    boolean hasSize = AttachmentRules.isUsableSize(declared.width(), declared.height());
    String key = "files/" + UUID.randomUUID();
    long id =
        attachments
            .create(
                conversationId,
                userId,
                new NewFile(
                    type.kind(),
                    type.contentType(),
                    Objects.requireNonNull(declared.fileName()),
                    size,
                    hasSize ? declared.width() : null,
                    hasSize ? declared.height() : null,
                    key))
            .orElseThrow(AttachmentService::notFound);
    return new Issued(id, storage.uploadLink(uploadKey(key), type.contentType(), size));
  }

  /**
   * 送られた実物を確かめ、使えるようにする。何度呼んでも結果は同じ
   *
   * <p>送る先の URL は期限まで何度でも使えるので、確かめたのと同じ中身を、画面が書き込めない場所へ写す
   *
   * @throws ApiException 自分のものでない・取り消した（404）。中身が申告と違う（400。ファイルも消す）。S3 に届かない（503）
   */
  public Attachment complete(long id, long userId) {
    Pending pending = attachments.pending(id, userId).orElseThrow(AttachmentService::notFound);
    if (pending.verified()) {
      return pending.attachment();
    }
    String key = pending.storageKey();
    AttachmentType type = Objects.requireNonNull(AttachmentType.of(pending.contentType()));
    boolean verified;
    try {
      Optional<Head> head = storage.head(uploadKey(key), AttachmentType.HEAD_BYTES);
      // 届いていなければ、大きさ0とみなす
      String error =
          AttachmentRules.contentError(
              type,
              pending.attachment().byteSize(),
              head.map(Head::content).orElse(new byte[0]),
              head.map(Head::size).orElse(0L));
      if (error != null) {
        attachments.deletePending(id, userId);
        throw ApiException.validation(List.of(new FieldError("file", error)));
      }
      storage.copy(uploadKey(key), head.orElseThrow().etag(), key, type.contentType());
    } catch (SdkException e) {
      log.warn("添付を確かめられなかった（{}）", key, e);
      throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "UNAVAILABLE");
    }
    verified = attachments.verify(id, clock.instant(), uploadKey(key));
    if (!verified) {
      // 写す間に取り消された。先に予定表が片付いていると、写したファイルが残るので、もう一度入れる
      deletions.add(key);
      throw notFound();
    }
    return pending.attachment();
  }

  /**
   * 投稿する前に取り消す
   *
   * @throws ApiException 自分のものでない・投稿した（404）
   */
  public void cancel(long id, long userId) {
    if (!attachments.deletePending(id, userId)) {
      throw notFound();
    }
  }

  /**
   * ファイルを読める、期限つきの URL
   *
   * @throws ApiException 見られない・ない（404）
   */
  public URI link(long id, long viewerId) {
    return storage.link(
        attachments.readableKey(id, viewerId).orElseThrow(AttachmentService::notFound));
  }

  @Scheduled(
      initialDelayString = "${app.storage.deletion-interval}",
      fixedDelayString = "${app.storage.deletion-interval}")
  void scheduled() {
    try {
      deleteUnused();
    } catch (RuntimeException e) {
      // DB に届かないなど。次の回でやり直す
      log.warn("使われなかった添付を片付けられなかった", e);
    }
  }

  /** 24時間たっても投稿に使われなかったものを、{@link #BATCH} 件まで消す */
  public int deleteUnused() {
    return attachments.deleteUnused(clock.instant().minus(UNUSED_TTL), BATCH);
  }

  /** 確かめる前のファイルの置き場所（DB のトリガーと同じ決まり。V9） */
  private static String uploadKey(String key) {
    return key.replace("files/", "uploads/");
  }

  private static ApiException notFound() {
    return new ApiException(HttpStatus.NOT_FOUND, "NOT_FOUND");
  }
}
