package com.okimoto.chat.common.config;

import static org.assertj.core.api.Assertions.assertThat;

import java.net.URI;
import java.time.Duration;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.boot.context.properties.bind.Binder;
import org.springframework.boot.context.properties.source.MapConfigurationPropertySource;

/** 置き場の設定の読み込み（docs/infrastructure.md 8.1）。AWS では宛先を空で渡すので、空が「宛先なし」になることを確かめる（手元では気づけないため） */
class StoragePropertiesTest {

  private static StorageProperties bind(Map<String, String> values) {
    return new Binder(new MapConfigurationPropertySource(values))
        .bind("app.storage", StorageProperties.class)
        .get();
  }

  @Test
  void 宛先を空で渡すと_宛先なしとして読み_SDKの既定の宛先を使う() {
    StorageProperties properties =
        bind(
            Map.of(
                "app.storage.bucket", "chat-prod",
                "app.storage.region", "ap-northeast-1",
                "app.storage.endpoint", "",
                "app.storage.public-endpoint", "",
                "app.storage.link-ttl", "15m"));

    assertThat(properties.endpoint()).isNull();
    assertThat(properties.publicEndpoint()).isNull();
    assertThat(properties.linkTtl()).isEqualTo(Duration.ofMinutes(15));
  }

  @Test
  void 手元では_LocalStackの宛先を読む() {
    StorageProperties properties =
        bind(
            Map.of(
                "app.storage.bucket", "chat-local",
                "app.storage.region", "ap-northeast-1",
                "app.storage.endpoint", "http://localstack:4566",
                "app.storage.public-endpoint", "http://localhost:4566",
                "app.storage.link-ttl", "15m"));

    assertThat(properties.endpoint()).isEqualTo(URI.create("http://localstack:4566"));
    assertThat(properties.publicEndpoint()).isEqualTo(URI.create("http://localhost:4566"));
  }
}
