package com.okimoto.chat.common.repository;

import java.net.URI;
import java.time.Duration;
import java.util.Optional;
import software.amazon.awssdk.core.sync.RequestBody;
import software.amazon.awssdk.services.s3.S3Client;
import software.amazon.awssdk.services.s3.model.MetadataDirective;
import software.amazon.awssdk.services.s3.model.NoSuchKeyException;
import software.amazon.awssdk.services.s3.presigner.S3Presigner;

/**
 * ファイルの置き場（非公開の S3。docs/infrastructure.md 3章）。届かないときは、SDK の {@code SdkException} をそのまま投げる
 *
 * <p>置き場所（キー）は、{@code avatars/}・{@code files/}・{@code uploads/} で分ける
 */
public class FileStorage {

  private final S3Client s3;
  private final S3Presigner presigner;
  private final String bucket;
  private final Duration linkTtl;

  public FileStorage(S3Client s3, S3Presigner presigner, String bucket, Duration linkTtl) {
    this.s3 = s3;
    this.presigner = presigner;
    this.bucket = bucket;
    this.linkTtl = linkTtl;
  }

  public void put(String key, byte[] content, String contentType) {
    s3.putObject(
        request -> request.bucket(bucket).key(key).contentType(contentType),
        RequestBody.fromBytes(content));
  }

  /** ないものを消しても失敗しない（やり直しても同じ結果になる） */
  public void delete(String key) {
    s3.deleteObject(request -> request.bucket(bucket).key(key));
  }

  /**
   * 置かれたファイルの先頭
   *
   * @param size ファイル全体の大きさ
   * @param etag 中身の目印。中身が変わると変わる
   */
  public record Head(byte[] content, long size, String etag) {}

  /** 先頭の {@code length} バイトまでを読む。なければ空 */
  public Optional<Head> head(String key, int length) {
    try {
      var response =
          s3.getObjectAsBytes(
              request -> request.bucket(bucket).key(key).range("bytes=0-" + (length - 1)));
      // 「bytes 0-511/1234」の、最後が全体の大きさ
      String range = response.response().contentRange();
      long size = Long.parseLong(range.substring(range.indexOf('/') + 1));
      return Optional.of(new Head(response.asByteArray(), size, response.response().eTag()));
    } catch (NoSuchKeyException e) {
      return Optional.empty();
    }
  }

  /** 中身が {@code etag} のままなら、別の場所へ写す。変わっていたら、SDK の例外になる */
  public void copy(String from, String etag, String to, String contentType) {
    s3.copyObject(request ->
        request
            .sourceBucket(bucket)
            .sourceKey(from)
            .copySourceIfMatch(etag)
            .destinationBucket(bucket)
            .destinationKey(to)
            .metadataDirective(MetadataDirective.REPLACE)
            .contentType(contentType));
  }

  /** 決めた期限（15分）だけ、この形式と大きさのファイルを置ける URL */
  public URI uploadLink(String key, String contentType, long size) {
    return URI.create(
        presigner
            .presignPutObject(request ->
                request
                    .signatureDuration(linkTtl)
                    .putObjectRequest(put ->
                        put.bucket(bucket).key(key).contentType(contentType).contentLength(size)))
            .url()
            .toString());
  }

  /** 決めた期限（15分）だけ読める URL */
  public URI link(String key) {
    return URI.create(
        presigner
            .presignGetObject(request ->
                request
                    .signatureDuration(linkTtl)
                    .getObjectRequest(get -> get.bucket(bucket).key(key)))
            .url()
            .toString());
  }
}
