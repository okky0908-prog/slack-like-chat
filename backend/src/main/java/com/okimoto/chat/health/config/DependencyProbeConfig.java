package com.okimoto.chat.health.config;

import com.okimoto.chat.health.service.DependencyProbe;
import java.sql.DriverManager;
import java.time.Duration;
import java.util.Map;
import java.util.Properties;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.jdbc.autoconfigure.JdbcConnectionDetails;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.data.redis.connection.RedisConnectionFactory;

/** DB・Redis につながるかを、決まった間隔で確かめる（docs/infrastructure.md 5章） */
@Configuration(proxyBeanMethods = false)
public class DependencyProbeConfig {

  /** 確かめる1回の待ち時間の上限（秒）。Redis の命令の待ち時間（application.yml）と同じ */
  private static final int TIMEOUT_SECONDS = 2;

  /** 起動の最後に Spring が動かし始め、終わるときに止める */
  @Bean
  DependencyProbe dependencyProbe(
      JdbcConnectionDetails db,
      RedisConnectionFactory redis,
      @Value("${app.dependency-probe.interval}") Duration interval) {
    return new DependencyProbe(Map.of("db", dbCheck(db), "redis", redisCheck(redis)), interval);
  }

  /**
   * DB に新しい接続を1本作って、使えるかを確かめ、すぐ閉じる。
   *
   * <p>処理が使う接続の貸し出し（HikariCP）からは借りない。借りると、処理が混んで貸し出しが空いていないときに、DB が動いていても失敗するため
   */
  public static DependencyProbe.Check dbCheck(JdbcConnectionDetails db) {
    return () -> {
      var properties = new Properties();
      properties.setProperty("user", db.getUsername());
      properties.setProperty("password", db.getPassword());
      // PostgreSQL の JDBC ドライバーの設定（秒）
      properties.setProperty("connectTimeout", String.valueOf(TIMEOUT_SECONDS));
      properties.setProperty("loginTimeout", String.valueOf(TIMEOUT_SECONDS));
      properties.setProperty("socketTimeout", String.valueOf(TIMEOUT_SECONDS));
      try (var connection = DriverManager.getConnection(db.getJdbcUrl(), properties)) {
        if (!connection.isValid(TIMEOUT_SECONDS)) {
          throw new IllegalStateException("DB の接続が使えない");
        }
      }
    };
  }

  /** Redis に PING を送る */
  public static DependencyProbe.Check redisCheck(RedisConnectionFactory redis) {
    return () -> {
      try (var connection = redis.getConnection()) {
        connection.ping();
      }
    };
  }
}
