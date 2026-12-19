package com.okimoto.chat.health;

import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.okimoto.chat.health.config.DependencyProbeConfig;
import com.okimoto.chat.support.TestcontainersConfiguration;
import java.net.ServerSocket;
import java.time.Duration;
import javax.sql.DataSource;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.jdbc.DataSourceBuilder;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.data.redis.connection.RedisConnectionFactory;
import org.springframework.data.redis.connection.RedisStandaloneConfiguration;
import org.springframework.data.redis.connection.lettuce.LettuceClientConfiguration;
import org.springframework.data.redis.connection.lettuce.LettuceConnectionFactory;
import org.springframework.test.context.ActiveProfiles;

/** DB・Redis につながるかの確かめ方（docs/infrastructure.md 5章）。本物の DB・Valkey ではつながり、誰も待っていないポートでは失敗する */
@Import(TestcontainersConfiguration.class)
@SpringBootTest
@ActiveProfiles("test")
class DependencyChecksTest {

  @Autowired private DataSource dataSource;
  @Autowired private RedisConnectionFactory redis;

  @Test
  void 本物のDBとValkeyには_つながる() {
    assertThatCode(() -> DependencyProbeConfig.dbCheck(dataSource).run())
        .doesNotThrowAnyException();
    assertThatCode(() -> DependencyProbeConfig.redisCheck(redis).run()).doesNotThrowAnyException();
  }

  @Test
  void DBにつながらなければ_失敗する() throws Exception {
    DataSource closed =
        DataSourceBuilder.create()
            .url("jdbc:postgresql://localhost:" + closedPort() + "/chat?connectTimeout=2")
            .username("chat")
            .password("chat")
            .build();

    assertThatThrownBy(() -> DependencyProbeConfig.dbCheck(closed).run())
        .isInstanceOf(Exception.class);
  }

  @Test
  void Redisにつながらなければ_失敗する() throws Exception {
    var factory =
        new LettuceConnectionFactory(
            new RedisStandaloneConfiguration("localhost", closedPort()),
            LettuceClientConfiguration.builder().commandTimeout(Duration.ofSeconds(2)).build());
    factory.afterPropertiesSet();
    factory.start();
    try {
      assertThatThrownBy(() -> DependencyProbeConfig.redisCheck(factory).run())
          .isInstanceOf(Exception.class);
    } finally {
      factory.destroy();
    }
  }

  /** 誰も待っていないポート（開いてすぐ閉じる） */
  private static int closedPort() throws Exception {
    try (var socket = new ServerSocket(0)) {
      return socket.getLocalPort();
    }
  }
}
