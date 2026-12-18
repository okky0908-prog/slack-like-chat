package com.okimoto.chat.auth;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.okimoto.chat.support.TestcontainersConfiguration;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.dao.DataAccessException;
import org.springframework.data.redis.core.RedisCallback;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.script.RedisScript;
import org.springframework.session.FindByIndexNameSessionRepository;
import org.springframework.session.Session;
import org.springframework.test.context.ActiveProfiles;

/**
 * メモリが一杯のとき（{@code noeviction}）の動き（docs/redis.md 9章・10章）。設計のときに Valkey 8.1 で確かめた表を、ElastiCache
 * で使う版と、アプリの Spring Session の設定（application.yml・SessionConfig）で確かめ直す。
 *
 * <p>上限は {@code maxmemory 1}（1バイト）にして、どの時点でも「一杯」にする。テストの共通の Valkey を使うので、テストのたびに上限を戻す。
 * テストのクラスは1つずつ順に流れる（Gradle も JUnit も並列にしていない）ので、ほかのテストとは重ならない
 */
@Import(TestcontainersConfiguration.class)
@SpringBootTest
@ActiveProfiles("test")
class ValkeyMemoryFullTest {

  @Autowired private FindByIndexNameSessionRepository<? extends Session> sessions;
  @Autowired private StringRedisTemplate redis;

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

  @AfterEach
  void unlimited() {
    setMaxMemory("0");
  }

  @Test
  void ログインの状態は消えず_読むこと_期限を延ばすこと_知らせを出すことはできる() {
    String alice = "user-" + UUID.randomUUID();
    Session session = saveSession(alice);
    String key = "chat:session:sessions:" + session.getId();

    setMaxMemory("1");

    assertThat(sessions.findById(session.getId())).isNotNull();
    assertThat(redis.expire(key, Duration.ofDays(15))).isTrue();
    assertThat(redis.convertAndSend("chat:events", "{}")).isNotNull();
    assertThat(sessions.findByPrincipalName(alice)).containsOnlyKeys(session.getId());
  }

  @Test
  void 新しいログインと_最後に使った時刻の更新は_書けずに失敗する() {
    Session existing = saveSession("user-" + UUID.randomUUID());

    setMaxMemory("1");

    assertThatThrownBy(() -> saveSession("user-" + UUID.randomUUID()))
        .isInstanceOf(DataAccessException.class)
        .hasStackTraceContaining("OOM");
    @SuppressWarnings("unchecked")
    var repository = (FindByIndexNameSessionRepository<Session>) sessions;
    Session loaded = repository.findById(existing.getId());
    loaded.setLastAccessedTime(Instant.now());
    assertThatThrownBy(() -> repository.save(loaded))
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
            List.of("chat:login:fail:" + UUID.randomUUID()),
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
                List.of("chat:login:fail:" + UUID.randomUUID()),
                String.valueOf(now - 900_000),
                String.valueOf(now),
                "attempt-1"))
        .isInstanceOf(DataAccessException.class)
        .hasStackTraceContaining("OOM");
  }

  @SuppressWarnings("unchecked")
  private Session saveSession(String principal) {
    var repository = (FindByIndexNameSessionRepository<Session>) sessions;
    Session session = repository.createSession();
    session.setAttribute(FindByIndexNameSessionRepository.PRINCIPAL_NAME_INDEX_NAME, principal);
    session.setAttribute("userId", 1L);
    repository.save(session);
    return session;
  }

  private void setMaxMemory(String bytes) {
    redis.execute(
        (RedisCallback<Object>)
            connection -> {
              connection.serverCommands().setConfig("maxmemory", bytes);
              return null;
            });
  }
}
