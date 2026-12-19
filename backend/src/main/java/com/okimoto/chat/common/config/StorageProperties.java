package com.okimoto.chat.common.config;

import java.net.URI;
import java.time.Duration;
import org.jspecify.annotations.Nullable;
import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * ファイルの置き場（S3）の設定（docs/infrastructure.md 8.1）
 *
 * @param bucket バケットの名前
 * @param region リージョン
 * @param endpoint サーバーがつなぐ先。手元とテストの LocalStack のときだけ渡す（AWS では空にして、SDK の既定の宛先を使う）
 * @param publicEndpoint ブラウザに渡す署名付き URL の宛先。手元の2台構成では、サーバーとブラウザから見た LocalStack の名前が違う（{@code
 *     localstack}・{@code localhost}）ので分ける。空なら {@code endpoint} と同じ
 * @param linkTtl 署名付き URL の期限（docs/non-functional.md N-43）
 */
@ConfigurationProperties("app.storage")
public record StorageProperties(
    String bucket,
    String region,
    @Nullable URI endpoint,
    @Nullable URI publicEndpoint,
    Duration linkTtl) {}
