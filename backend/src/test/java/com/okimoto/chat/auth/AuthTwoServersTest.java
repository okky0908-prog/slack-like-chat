package com.okimoto.chat.auth;

import static org.assertj.core.api.Assertions.assertThat;

import com.okimoto.chat.support.TestBrowser;
import com.okimoto.chat.support.TwoServers;
import java.util.Map;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;

/** 2台でのログイン（docs/features.md F-02）。ログインの状態は Valkey にあるので、どちらのサーバーでも使える */
class AuthTwoServersTest {

  private static TwoServers servers;

  @BeforeAll
  static void start() {
    servers = TwoServers.start();
  }

  @AfterAll
  static void stop() {
    servers.close();
  }

  @Test
  void AC_F02_5_サーバー1でログインすると_サーバー2でもそのまま使え_サーバー2でログアウトするとサーバー1でも使えない() {
    String username = "two" + Long.toString(System.nanoTime(), 36);
    TestBrowser browser = new TestBrowser(servers.first().port());
    browser.post("/api/auth/signup", Map.of("username", username, "password", "correct horse"));

    browser.useServer(servers.second().port());
    assertThat(browser.get("/api/me").json().get("username").asString()).isEqualTo(username);
    assertThat(browser.post("/api/auth/logout").status()).isEqualTo(204);

    browser.useServer(servers.first().port());
    assertThat(browser.get("/api/me").status()).isEqualTo(401);
  }

  @Test
  void AC_F05_3_2台のサーバーに分けて失敗しても_合わせて5回で止まる() {
    String username = "two" + Long.toString(System.nanoTime(), 36);
    new TestBrowser(servers.first().port())
        .post("/api/auth/signup", Map.of("username", username, "password", "correct horse"));
    var wrong = Map.of("username", username, "password", "wrong password");

    for (int i = 0; i < 5; i++) {
      int port = i % 2 == 0 ? servers.first().port() : servers.second().port();
      assertThat(new TestBrowser(port).post("/api/auth/login", wrong).status()).isEqualTo(401);
    }

    var right = Map.of("username", username, "password", "correct horse");
    assertThat(new TestBrowser(servers.first().port()).post("/api/auth/login", right).status())
        .isEqualTo(429);
    assertThat(new TestBrowser(servers.second().port()).post("/api/auth/login", right).status())
        .isEqualTo(429);
  }
}
