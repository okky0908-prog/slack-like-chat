package com.okimoto.chat.auth;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.okimoto.chat.support.TestcontainersConfiguration;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.dao.DataAccessException;
import org.springframework.data.redis.connection.RedisStandaloneConfiguration;
import org.springframework.data.redis.connection.lettuce.LettuceConnectionFactory;
import org.springframework.data.redis.core.RedisCallback;
import org.springframework.data.redis.core.RedisTemplate;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.script.RedisScript;
import org.springframework.data.redis.serializer.GenericJacksonJsonRedisSerializer;
import org.springframework.data.redis.serializer.RedisSerializer;
import org.springframework.session.FindByIndexNameSessionRepository;
import org.springframework.session.Session;
import org.springframework.session.data.redis.RedisIndexedSessionRepository;
import org.testcontainers.containers.GenericContainer;

/**
 * メモリが一杯のとき（{@code noeviction}）の動き（docs/redis.md 9章・10章）。設計のときに Valkey 8.1 で確かめた表を、ElastiCache
 * で使う版と Spring Session の組み合わせで確かめ直す。
 *
 * <p>上限を変えるので、ほかのテストと共有しない専用のコンテナを使う。上限は {@code maxmemory 1}（1バイト）にして、どの時点でも「一杯」にする
 */
class ValkeyMemoryFullTest {

  private static final GenericContainer<?> VALKEY = TestcontainersConfiguration.valkey();
  private static LettuceConnectionFactory connections;
  private static StringRedisTemplate redis;
  private static RedisIndexedSessionRepository sessions;

  /** ログイン試行の制限の Lua の形（docs/redis.md 4章）。先に古い記録を消してから、今回の分を足す */
  private static final RedisScript<Long> CLEAN_THEN_ADD =
      RedisScript.of(
          """
          redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', ARGV[1])
          redis.call('ZADD', KEYS[1], ARGV[2], ARGV[3])
          redis.call('PEXPIRE', KEYS[1], 900000)
          return redis.call('ZCARD', KEYS[1])
          """,
          Long.class);

  /** 比べるための形：先に足す */
  private static final RedisScript<Long> ADD_FIRST =
      RedisScript.of(
          """
          redis.call('ZADD', KEYS[1], ARGV[2], ARGV[3])
          return redis.call('ZCARD', KEYS[1])
          """,
          Long.class);

  @BeforeAll
  static void start() {
    VALKEY.start();
    connections =
        new LettuceConnectionFactory(
            new RedisStandaloneConfiguration(VALKEY.getHost(), VALKEY.getMappedPort(6379)));
    connections.start();
    redis = new StringRedisTemplate(connections);

    // アプリの設定（application.yml の spring.session と SessionConfig）と同じ形で組み立てる
    RedisTemplate<String, Object> template = new RedisTemplate<>();
    template.setConnectionFactory(connections);
    template.setKeySerializer(RedisSerializer.string());
    template.setHashKeySerializer(RedisSerializer.string());
    RedisSerializer<Object> json = GenericJacksonJsonRedisSerializer.builder().build();
    template.setValueSerializer(json);
    template.setHashValueSerializer(json);
    template.afterPropertiesSet();
    sessions = new RedisIndexedSessionRepository(template);
    sessions.setRedisKeyNamespace("chat:session");
    sessions.setDefaultMaxInactiveInterval(Duration.ofDays(14));
  }

  @AfterAll
  static void stop() {
    connections.destroy();
    VALKEY.stop();
  }

  @BeforeEach
  void unlimited() {
    setMaxMemory("0");
  }

  @Test
  void ログインの状態は消えず_読むこと_期限を延ばすこと_知らせを出すことはできる() {
    var session = saveSession("alice");
    String key = "chat:session:sessions:" + session.getId();

    setMaxMemory("1");

    assertThat(sessions.findById(session.getId())).isNotNull();
    assertThat(redis.expire(key, Duration.ofDays(15))).isTrue();
    assertThat(redis.convertAndSend("chat:events", "{}")).isNotNull();
    assertThat(sessions.findByPrincipalName("alice")).containsOnlyKeys(session.getId());
  }

  @Test
  void 新しいログインと_最後に使った時刻の更新は_書けずに失敗する() {
    var existing = saveSession("bob");

    setMaxMemory("1");

    assertThatThrownBy(() -> saveSession("carol"))
        .isInstanceOf(DataAccessException.class)
        .hasStackTraceContaining("OOM");
    var loaded = sessions.findById(existing.getId());
    loaded.setLastAccessedTime(Instant.now());
    assertThatThrownBy(() -> sessions.save(loaded))
        .isInstanceOf(DataAccessException.class)
        .hasStackTraceContaining("OOM");
  }

  @Test
  void ログイン試行の制限のLuaは_先に古い記録を消す形なら_初めての人でも数えられる() {
    setMaxMemory("1");

    long now = Instant.now().toEpochMilli();
    Long count =
        redis.execute(
            CLEAN_THEN_ADD,
            List.of("chat:login:fail:new-user"),
            String.valueOf(now - 900_000),
            String.valueOf(now),
            "attempt-1");

    assertThat(count).isEqualTo(1L);
  }

  @Test
  void 先に足す形のLuaは_書けずに失敗する() {
    setMaxMemory("1");

    long now = Instant.now().toEpochMilli();
    assertThatThrownBy(() ->
            redis.execute(
                ADD_FIRST,
                List.of("chat:login:fail:other-user"),
                String.valueOf(now - 900_000),
                String.valueOf(now),
                "attempt-1"))
        .isInstanceOf(DataAccessException.class)
        .hasStackTraceContaining("OOM");
  }

  private static Session saveSession(String principal) {
    var session = sessions.createSession();
    session.setAttribute(FindByIndexNameSessionRepository.PRINCIPAL_NAME_INDEX_NAME, principal);
    session.setAttribute("userId", 1L);
    sessions.save(session);
    return session;
  }

  private static void setMaxMemory(String bytes) {
    redis.execute(
        (RedisCallback<Object>)
            connection -> {
              connection.serverCommands().setConfig("maxmemory", bytes);
              return null;
            });
  }
}
