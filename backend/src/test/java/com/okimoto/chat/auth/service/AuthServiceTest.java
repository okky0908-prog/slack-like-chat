package com.okimoto.chat.auth.service;

import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.okimoto.chat.auth.redis.LoginAttempts;
import com.okimoto.chat.auth.repository.UserRepository;
import com.okimoto.chat.common.service.ApiException;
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
        new AuthService(mock(UserRepository.class), NoOpPasswordEncoder.getInstance(), attempts);

    assertThatThrownBy(() -> service.login("alice", "password"))
        .isInstanceOfSatisfying(
            ApiException.class,
            e -> org.assertj.core.api.Assertions.assertThat(e.code()).isEqualTo("UNAVAILABLE"));
  }
}
