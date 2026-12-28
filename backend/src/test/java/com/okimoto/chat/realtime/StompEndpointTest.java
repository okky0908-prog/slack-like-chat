package com.okimoto.chat.realtime;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.awaitility.Awaitility.await;

import com.okimoto.chat.support.StompTestClient;
import com.okimoto.chat.support.StompTestClient.Connect;
import com.okimoto.chat.support.TestLogins;
import com.okimoto.chat.support.TestLogins.Login;
import com.okimoto.chat.support.TestcontainersConfiguration;
import java.time.Duration;
import java.util.concurrent.atomic.AtomicLong;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.SpringBootTest.WebEnvironment;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.context.annotation.Import;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.messaging.simp.SimpMessagingTemplate;
import org.springframework.test.context.ActiveProfiles;

/** STOMP の受け口（/ws。docs/api.md 4.1〜4.4）。段階0 で確かめること（4.5）のうち、サーバーだけで確かめられるもの */
@Import({TestcontainersConfiguration.class, TestLogins.class})
@SpringBootTest(webEnvironment = WebEnvironment.RANDOM_PORT)
@ActiveProfiles("test")
class StompEndpointTest {

  private static final AtomicLong USER_IDS = new AtomicLong(1000);

  @LocalServerPort private int port;
  @Autowired private StringRedisTemplate redis;
  @Autowired private TestLogins logins;
  @Autowired private SimpMessagingTemplate messaging;

  private long newUserId() {
    return USER_IDS.incrementAndGet();
  }

  @Test
  void AC_C_1_ログインしていなければ_つなぐ前に401で断る() {
    var connect = new Connect(port, null, StompTestClient.ORIGIN, "x", "x", new long[] {0, 0});

    assertThatThrownBy(() -> StompTestClient.connect(connect)).hasStackTraceContaining("401");
  }

  @Test
  void 接続元がこのアプリでなければ_つなぐ前に403で断る() {
    Login login = logins.login(newUserId());
    var connect = Connect.loggedIn(port, login.cookie()).withOrigin("https://evil.example");

    assertThatThrownBy(() -> StompTestClient.connect(connect)).hasStackTraceContaining("403");
  }

  @Test
  void CONNECTのCSRFの値は_CookieのXSRF_TOKENの値をそのまま入れれば通り_違えばERRORで切られる() throws Exception {
    Login login = logins.login(newUserId());

    try (var ok = StompTestClient.connect(Connect.loggedIn(port, login.cookie()))) {
      assertThat(ok.isOpen()).isTrue();
    }
    try (var wrong =
        StompTestClient.attempt(Connect.loggedIn(port, login.cookie()).withXsrfHeader("wrong"))) {
      wrong.awaitErrorAndClose();
    }
  }

  @Test
  void ERRORで切られたあと_正しいCSRFの値でつなぎ直せる() throws Exception {
    Login login = logins.login(newUserId());
    try (var wrong =
        StompTestClient.attempt(Connect.loggedIn(port, login.cookie()).withXsrfHeader(null))) {
      wrong.awaitErrorAndClose();
    }

    try (var again = StompTestClient.connect(Connect.loggedIn(port, login.cookie()))) {
      again.subscribeEvents().awaitMessage("\"type\":\"ready\"");
    }
  }

  @Test
  void 購読するとreadyが_その接続だけに届く() throws Exception {
    long userId = newUserId();
    Login login = logins.login(userId);
    try (var first = StompTestClient.connect(Connect.loggedIn(port, login.cookie()));
        var second = StompTestClient.connect(Connect.loggedIn(port, login.cookie()))) {
      first.subscribeEvents().awaitMessage("\"type\":\"ready\"");

      second.subscribeEvents().awaitMessage("\"type\":\"ready\"");
      // 同じ人のすべての接続に届く知らせを送り、それが届いた時点で、ほかの接続の ready が届いていないことを見る
      messaging.convertAndSendToUser(
          String.valueOf(userId), "/queue/events", "{\"type\":\"probe\"}");
      first.awaitMessage("probe");

      assertThat(first.messages()).filteredOn(m -> m.contains("ready")).hasSize(1);
    }
  }

  @ParameterizedTest
  @ValueSource(strings = {"/queue/events", "/topic/anything", "/user/queue/other", "/app/typing"})
  void 許していない購読先は_ERRORで切られる(String destination) throws Exception {
    Login login = logins.login(newUserId());
    try (var client = StompTestClient.connect(Connect.loggedIn(port, login.cookie()))) {
      client.subscribe(destination);

      client.awaitErrorAndClose();
    }
  }

  @Test
  void 許していない送り先は_ERRORで切られ_入力中の送り先は切られない() throws Exception {
    long userId = newUserId();
    Login login = logins.login(userId);
    try (var allowed = StompTestClient.connect(Connect.loggedIn(port, login.cookie()));
        var denied = StompTestClient.connect(Connect.loggedIn(port, login.cookie()))) {
      allowed.subscribeEvents().awaitMessage("ready");
      allowed.send("/app/typing", "{}");
      denied.send("/app/other", "{}");

      denied.awaitErrorAndClose();
      messaging.convertAndSendToUser(
          String.valueOf(userId), "/queue/events", "{\"type\":\"probe\"}");
      allowed.awaitMessage("probe");
      assertThat(allowed.isOpen()).isTrue();
    }
  }

  @Test
  void ログインの状態が消えると_4401で閉じる() throws Exception {
    // ログアウト・パスワードの変更・退会は、ログインの状態を消す（docs/api.md 4.4。ログアウトの API からは auth.AuthApiTest で確かめる）
    Login login = logins.login(newUserId());
    try (var client = StompTestClient.connect(Connect.loggedIn(port, login.cookie()))) {
      client.subscribeEvents().awaitMessage("ready");

      logins.delete(login);

      assertThat(client.awaitClose(Duration.ofSeconds(1)).getCode()).isEqualTo(4401);
    }
  }

  @Test
  void ログインの期限が切れると_4401で閉じる() throws Exception {
    Login login = logins.login(newUserId(), Duration.ofSeconds(1));
    try (var client = StompTestClient.connect(Connect.loggedIn(port, login.cookie()))) {
      // Valkey は期限の過ぎたキーを少しずつ見回って消すので、ほかのテストのログインが多く残っていると10秒を超える。触れると、その場で消えて知らせが出る
      await()
          .atMost(Duration.ofSeconds(10))
          .until(() -> !redis.hasKey("chat:session:sessions:expires:" + login.sessionId()));
      assertThat(client.awaitClose(Duration.ofSeconds(1)).getCode()).isEqualTo(4401);
    }
  }
}
