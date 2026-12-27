package com.okimoto.chat.presence.config;

import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * オンライン状態の設定（application.yml の app.presence。docs/redis.md 5章）
 *
 * @param ttl 最後に延ばしてから、オンラインとみなす時間
 * @param activeWithin この時間のうちに画面から何か届いた接続だけ、期限を延ばす
 */
@ConfigurationProperties("app.presence")
public record PresenceProperties(Duration ttl, Duration activeWithin) {}
