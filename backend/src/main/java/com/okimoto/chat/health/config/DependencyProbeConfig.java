package com.okimoto.chat.health.config;

import com.okimoto.chat.health.service.DependencyProbe;
import java.time.Duration;
import java.util.Map;
import javax.sql.DataSource;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.data.redis.connection.RedisConnectionFactory;

/** DB・Redis につながるかを、決まった間隔で確かめる（docs/infrastructure.md 5章） */
@Configuration(proxyBeanMethods = false)
public class DependencyProbeConfig {

  /** 確かめる1回の待ち時間の上限（秒）。DB の接続を借りる待ち時間（application.yml）も同じ2秒にしてある */
  private static final int TIMEOUT_SECONDS = 2;

  @Bean(destroyMethod = "stop")
  DependencyProbe dependencyProbe(
      DataSource dataSource,
      RedisConnectionFactory redis,
      @Value("${app.dependency-probe.interval}") Duration interval) {
    var probe = new DependencyProbe(Map.of("db", dbCheck(dataSource), "redis", redisCheck(redis)));
    probe.start(interval);
    return probe;
  }

  /** DB の接続を借りて、使えるかを確かめる */
  public static DependencyProbe.Check dbCheck(DataSource dataSource) {
    return () -> {
      try (var connection = dataSource.getConnection()) {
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
