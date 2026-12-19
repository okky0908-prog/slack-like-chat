package com.okimoto.chat.realtime.config;

import java.time.Duration;
import java.util.List;
import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * WebSocket の設定（application.yml の app.websocket。docs/api.md 4.1）
 *
 * @param allowedOrigins つないでよい接続元（このアプリの画面の URL）
 * @param heartbeat 心拍の間隔（画面とサーバーが送り合う）
 * @param idleTimeout この時間、何も届かなければ切る
 * @param idleCheckInterval 切るかどうかを確かめる間隔
 */
@ConfigurationProperties("app.websocket")
public record WebSocketProperties(
    List<String> allowedOrigins,
    Duration heartbeat,
    Duration idleTimeout,
    Duration idleCheckInterval) {}
