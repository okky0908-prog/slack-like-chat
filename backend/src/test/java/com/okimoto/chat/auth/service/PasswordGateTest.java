package com.okimoto.chat.auth.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.okimoto.chat.auth.redis.LoginAttempts;
import com.okimoto.chat.auth.redis.LoginAttempts.Attempt;
import java.time.Duration;
import org.junit.jupiter.api.Test;
import org.springframework.data.redis.RedisConnectionFailureException;
import org.springframework.security.crypto.password.NoOpPasswordEncoder;

/** 数えてから確かめる部品のうち、本物の Valkey では起こしにくい場合 */
class PasswordGateTest {

  @Test
  void 違うパスワードのあとに止める印を付けられなくても_違うと答える() {
    // 失敗の記録は残っているので、次の試しは断れる（docs/redis.md 4章）
    LoginAttempts attempts = mock(LoginAttempts.class);
    Attempt attempt = new Attempt(true, Duration.ZERO, 5);
    when(attempts.begin("alice")).thenReturn(attempt);
    doThrow(new RedisConnectionFailureException("down")).when(attempts).failed("alice", attempt);
    var gate = new PasswordGate(NoOpPasswordEncoder.getInstance(), attempts);

    assertThat(gate.verify("alice", "wrong", "password")).isFalse();
  }

  @Test
  void ハッシュがなければ_どのパスワードとも一致しない() {
    LoginAttempts attempts = mock(LoginAttempts.class);
    when(attempts.begin("alice")).thenReturn(new Attempt(true, Duration.ZERO, 1));
    var gate = new PasswordGate(NoOpPasswordEncoder.getInstance(), attempts);

    // 使われないハッシュと同じ文字を送っても、一致にしない
    assertThat(gate.verify("alice", "unused password for timing", null)).isFalse();
  }
}
