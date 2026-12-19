package com.okimoto.chat.health;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.okimoto.chat.health.config.DependencyProbeConfig;
import com.okimoto.chat.health.service.DependencyProbe;
import com.okimoto.chat.support.TestcontainersConfiguration;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.net.ServerSocket;
import java.sql.Connection;
import java.time.Duration;
import java.util.ArrayList;
import javax.sql.DataSource;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.jdbc.autoconfigure.JdbcConnectionDetails;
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

  @Autowired private JdbcConnectionDetails db;
  @Autowired private DataSource dataSource;
  @Autowired private RedisConnectionFactory redis;
  @Autowired private DependencyProbe probe;

  @Test
  void 起動すると_確かめ始めている() {
    assertThat(probe.isRunning()).isTrue();
  }

  @Test
  void 接続の貸し出しがすべて使われていても_DBにはつながるとみなす() throws Exception {
    // application-test.yml の maximum-pool-size（5）だけ借りたままにする
    var borrowed = new ArrayList<Connection>();
    try {
      for (int i = 0; i < 5; i++) {
        borrowed.add(dataSource.getConnection());
      }

      assertThatCode(() -> DependencyProbeConfig.dbCheck(db).run()).doesNotThrowAnyException();
    } finally {
      for (var connection : borrowed) {
        connection.close();
      }
    }
  }

  @Test
  void 本物のDBとValkeyには_つながる() {
    assertThatCode(() -> DependencyProbeConfig.dbCheck(db).run()).doesNotThrowAnyException();
    assertThatCode(() -> DependencyProbeConfig.redisCheck(redis).run()).doesNotThrowAnyException();
  }

  @Test
  void DBにつながらなければ_失敗する() {
    JdbcConnectionDetails closed =
        new JdbcConnectionDetails() {
          @Override
          public String getJdbcUrl() {
            return "jdbc:postgresql://localhost:" + closedPort() + "/chat";
          }

          @Override
          public String getUsername() {
            return "chat";
          }

          @Override
          public String getPassword() {
            return "chat";
          }
        };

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
  private static int closedPort() {
    try (var socket = new ServerSocket(0)) {
      return socket.getLocalPort();
    } catch (IOException e) {
      throw new UncheckedIOException(e);
    }
  }
}
