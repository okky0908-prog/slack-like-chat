package com.okimoto.chat.auth.config;

import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * ログイン試行の制限（application.yml の app.login-limit。docs/features.md F-05、docs/redis.md 4章）
 *
 * @param maxFailures 止めるまでの失敗の回数
 * @param window 失敗を数える時間と、止める時間
 */
@ConfigurationProperties("app.login-limit")
public record LoginLimitProperties(int maxFailures, Duration window) {}
