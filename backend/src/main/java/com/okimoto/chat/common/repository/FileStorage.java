package com.okimoto.chat.common.repository;

import java.net.URI;
import java.time.Duration;
import software.amazon.awssdk.core.sync.RequestBody;
import software.amazon.awssdk.services.s3.S3Client;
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
