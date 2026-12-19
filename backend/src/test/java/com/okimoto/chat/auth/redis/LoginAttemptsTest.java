package com.okimoto.chat.auth.redis;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.awaitility.Awaitility.await;

import com.okimoto.chat.auth.redis.LoginAttempts.Attempt;
import com.okimoto.chat.support.TestcontainersConfiguration;
import java.time.Duration;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.dao.DataAccessException;
import org.springframework.data.redis.core.RedisCallback;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.test.context.ActiveProfiles;

/**
 * ログイン試行の制限（docs/redis.md 4章）の Redis の部分。15分を待てないので、回数と時間を渡して部品を作る。
 *
 * <p>メモリが一杯のテストは、共通の Valkey の上限を変える（{@code ValkeyMemoryFullTest} と同じ。テストのたびに戻す）
 */
@Import(TestcontainersConfiguration.class)
@SpringBootTest
@ActiveProfiles("test")
class LoginAttemptsTest {

  private static final Duration WINDOW = Duration.ofMinutes(15);

  @Autowired private StringRedisTemplate redis;

  private final String username = "u" + UUID.randomUUID().toString().substring(0, 8);

  @AfterEach
  void unlimited() {
    setMaxMemory("0");
  }

  private LoginAttempts attempts(Duration window) {
    return new LoginAttempts(redis, 5, window);
  }

  private static void fail(LoginAttempts attempts, String username, int times) {
    for (int i = 0; i < times; i++) {
      Attempt attempt = attempts.begin(username);
      assertThat(attempt.allowed()).as("%d回目", i + 1).isTrue();
      attempts.failed(username, attempt);
    }
  }

  @Test
  void AC_F05_1_4回失敗しても5回目は試せ_正しければ回数は0に戻る() {
    LoginAttempts attempts = attempts(WINDOW);
    fail(attempts, username, 4);

    Attempt fifth = attempts.begin(username);
    assertThat(fifth.allowed()).isTrue();
    assertThat(fifth.count()).isEqualTo(5);
    attempts.succeeded(username);

    assertThat(attempts.begin(username).count()).isEqualTo(1);
  }

  @Test
  void AC_F05_2_5回失敗すると止まり_残りの時間を返す() {
    LoginAttempts attempts = attempts(WINDOW);
    fail(attempts, username, 5);

    Attempt sixth = attempts.begin(username);

    assertThat(sixth.allowed()).isFalse();
    assertThat(sixth.retryAfter()).isPositive().isLessThanOrEqualTo(WINDOW);
    // 止めたあとは失敗の記録を消し、止めている印だけを残す
    assertThat(redis.hasKey("chat:login:fail:" + username)).isFalse();
    assertThat(redis.hasKey("chat:login:lock:" + username)).isTrue();
  }

  @Test
  void AC_F05_2_決めた時間がたつと_また試せる() {
    LoginAttempts attempts = attempts(Duration.ofSeconds(1));
    fail(attempts, username, 5);
    assertThat(attempts.begin(username).allowed()).isFalse();

    await().atMost(Duration.ofSeconds(5)).until(() -> attempts.begin(username).allowed());
  }

  @Test
  void 決めた時間より古い失敗は数えない() {
    // キーの期限は新しい失敗のたびに延びるので、古い記録は Lua の中で消す
    String key = "chat:login:fail:" + username;
    for (int i = 0; i < 5; i++) {
      redis.opsForZSet().add(key, "old-" + i, i);
    }
    redis.expire(key, WINDOW);

    Attempt attempt = attempts(WINDOW).begin(username);

    assertThat(attempt.allowed()).isTrue();
    assertThat(attempt.count()).isEqualTo(1);
  }

  @Test
  void 確かめる前に数えるので_同時に送られても5回を超えて試せない() {
    // 確かめたあとに数えると、5回目の結果が出る前に送られた分は、すべて試せてしまう
    LoginAttempts attempts = attempts(WINDOW);
    for (int i = 0; i < 5; i++) {
      assertThat(attempts.begin(username).allowed()).isTrue();
    }

    assertThat(attempts.begin(username).allowed()).isFalse();
  }

  @Test
  void メモリが一杯でも数えられ_止める印を書けなくても_失敗の記録で止める() {
    LoginAttempts attempts = attempts(WINDOW);
    setMaxMemory("1");
    fail(attempts, username, 4);
    Attempt fifth = attempts.begin(username);

    // 止める印は新しく書くので、メモリが一杯だと書けない。失敗の記録は消さずに残す
    assertThatThrownBy(() -> attempts.failed(username, fifth))
        .isInstanceOf(DataAccessException.class);

    assertThat(attempts.begin(username).allowed()).isFalse();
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
