package com.okimoto.chat.auth.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.okimoto.chat.auth.redis.LoginAttempts;
import com.okimoto.chat.auth.redis.LoginAttempts.Attempt;
import com.okimoto.chat.auth.repository.UserRepository;
import com.okimoto.chat.auth.repository.UserRepository.Credentials;
import com.okimoto.chat.common.service.ApiException;
import java.time.Duration;
import java.util.Optional;
import org.junit.jupiter.api.Test;
import org.springframework.data.redis.RedisConnectionFailureException;
import org.springframework.security.crypto.password.NoOpPasswordEncoder;

/** ログインの確かめのうち、本物の Redis では起こしにくい場合（Redis が使えない） */
class AuthServiceTest {

  @Test
  void 失敗の回数を数えられなければ_ログインを503で断る() {
    // 数えられないまま通すと、総当たりを防げなくなる（docs/non-functional.md 5.1）
    LoginAttempts attempts = mock(LoginAttempts.class);
    when(attempts.begin(anyString())).thenThrow(new RedisConnectionFailureException("down"));
    var service =
        new AuthService(
            mock(UserRepository.class),
            new PasswordGate(NoOpPasswordEncoder.getInstance(), attempts));

    assertThatThrownBy(() -> service.login("alice", "password"))
        .isInstanceOfSatisfying(
            ApiException.class, e -> assertThat(e.code()).isEqualTo("UNAVAILABLE"));
  }

  @Test
  void 正しいパスワードのあとに回数を消せなくても_ログインは通す() {
    // パスワードは正しいので、本人を断らない。失敗の記録が残るだけ（次の試しで数えられる）
    UserRepository users = mock(UserRepository.class);
    when(users.findCredentials("alice")).thenReturn(Optional.of(new Credentials(7, "password")));
    LoginAttempts attempts = mock(LoginAttempts.class);
    when(attempts.begin("alice")).thenReturn(new Attempt(true, Duration.ZERO, 1));
    doThrow(new RedisConnectionFailureException("down")).when(attempts).succeeded("alice");
    var service =
        new AuthService(users, new PasswordGate(NoOpPasswordEncoder.getInstance(), attempts));

    assertThat(service.login("alice", "password")).isEqualTo(7);
  }
}
