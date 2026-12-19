package com.okimoto.chat.common.config;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.IOException;
import java.net.URI;
import java.time.Duration;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.boot.context.properties.bind.Binder;
import org.springframework.boot.context.properties.source.MapConfigurationPropertySource;
import org.springframework.boot.env.YamlPropertySourceLoader;
import org.springframework.core.env.StandardEnvironment;
import org.springframework.core.io.ClassPathResource;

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
  void 環境変数を渡さなければ_宛先なしになる() throws IOException {
    // AWS で S3_ENDPOINT を渡し忘れても、LocalStack を向かない。手元の bootRun は build.gradle.kts、2台構成は compose.yaml
    // で渡す
    var sources =
        new YamlPropertySourceLoader()
            .load("application", new ClassPathResource("application.yml"));
    var environment = new StandardEnvironment();
    sources.forEach(environment.getPropertySources()::addLast);
    environment
        .getPropertySources()
        .remove(StandardEnvironment.SYSTEM_ENVIRONMENT_PROPERTY_SOURCE_NAME);

    StorageProperties properties =
        Binder.get(environment).bind("app.storage", StorageProperties.class).get();

    assertThat(properties.endpoint()).isNull();
    assertThat(properties.publicEndpoint()).isNull();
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
