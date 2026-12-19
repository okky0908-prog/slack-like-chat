package com.okimoto.chat.realtime.config;

import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * サーバーのあいだの知らせの設定（application.yml の app.realtime。docs/redis.md 7章）
 *
 * @param pingInterval 自分あての確認を出す間隔
 * @param pingTimeout 確認が戻ってこないとみなし、購読をつなぎ直すまでの時間
 */
@ConfigurationProperties("app.realtime")
public record RealtimeProperties(Duration pingInterval, Duration pingTimeout) {}
