package com.okimoto.chat.auth;

import static org.assertj.core.api.Assertions.assertThat;

import com.okimoto.chat.support.StompTestClient;
import com.okimoto.chat.support.StompTestClient.Connect;
import com.okimoto.chat.support.TestBrowser;
import com.okimoto.chat.support.TestBrowser.Response;
import com.okimoto.chat.support.TestcontainersConfiguration;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.atomic.AtomicLong;
import org.jooq.DSLContext;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.SpringBootTest.WebEnvironment;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.context.annotation.Import;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.test.context.ActiveProfiles;

/** 登録・ログイン・ログアウト（docs/api.md 2.1、docs/features.md F-01・F-02） */
@Import(TestcontainersConfiguration.class)
@SpringBootTest(webEnvironment = WebEnvironment.RANDOM_PORT)
@ActiveProfiles("test")
class AuthApiTest {

  private static final AtomicLong NAMES = new AtomicLong();
  private static final String PASSWORD = "correct horse";

  @LocalServerPort private int port;
  @Autowired private DSLContext db;
  @Autowired private StringRedisTemplate redis;

  /** テストごとに重ならないユーザーID（4〜20文字の小文字・数字） */
  private static String newUsername() {
    return "u" + Long.toString(System.nanoTime(), 36) + NAMES.incrementAndGet();
  }

  private TestBrowser browser() {
    return new TestBrowser(port);
  }

  private static Response signup(TestBrowser browser, String username, String password) {
    return browser.post("/api/auth/signup", Map.of("username", username, "password", password));
  }

  private static Response login(TestBrowser browser, String username, String password) {
    return browser.post("/api/auth/login", Map.of("username", username, "password", password));
  }

  @Test
  void AC_F01_1_登録すると_ログインした状態になり_表示名はユーザーIDになる() {
    TestBrowser browser = browser();
    String username = newUsername();

    Response signup = signup(browser, username, PASSWORD);

    assertThat(signup.status()).isEqualTo(201);
    Response me = browser.get("/api/me");
    assertThat(me.status()).isEqualTo(200);
    assertThat(me.json().get("id").asLong()).isEqualTo(signup.json().get("id").asLong());
    assertThat(me.json().get("username").asString()).isEqualTo(username);
    assertThat(me.json().get("displayName").asString()).isEqualTo(username);
    assertThat(me.json().get("statusText").asString()).isEmpty();
  }

  @Test
  void AC_F01_2_決まりの外の入力は_項目ごとの理由を400で返し_登録しない() {
    TestBrowser browser = browser();

    Response response = signup(browser, "abc", "a".repeat(73));

    assertThat(response.status()).isEqualTo(400);
    assertThat(response.header("Content-Type")).startsWith("application/problem+json");
    assertThat(response.json().get("code").asString()).isEqualTo("VALIDATION_ERROR");
    assertThat(response.json().get("errors").toString())
        .isEqualTo(
            "[{\"field\":\"username\",\"code\":\"TOO_SHORT\"},"
                + "{\"field\":\"password\",\"code\":\"TOO_LONG\"}]");
    assertThat(response.json().get("requestId").asString()).isNotBlank();
    assertThat(browser.get("/api/me").status()).isEqualTo(401);
  }

  @Test
  void AC_F01_1_AC_F01_3_大文字で登録すると小文字で保存し_大文字と小文字の違いだけのIDは409() {
    String username = newUsername();
    assertThat(
            signup(browser(), username.toUpperCase(), PASSWORD).json().get("username").asString())
        .isEqualTo(username);

    Response taken = signup(browser(), username, PASSWORD);

    assertThat(taken.status()).isEqualTo(409);
    assertThat(taken.json().get("code").asString()).isEqualTo("USERNAME_TAKEN");
  }

  @Test
  void AC_F01_3_退会した人のユーザーIDでは登録できない() {
    String username = newUsername();
    db.execute(
        "insert into users (username, display_name, deleted_at) values (?, ?, now())",
        username,
        username);

    assertThat(signup(browser(), username, PASSWORD).status()).isEqualTo(409);
  }

  @Test
  void AC_F01_3_同じユーザーIDで同時に登録しても_1件だけになる() {
    String username = newUsername();
    var requests =
        List.of(1, 2, 3, 4).stream()
            .map(i -> CompletableFuture.supplyAsync(() -> signup(browser(), username, PASSWORD)))
            .toList();

    List<Integer> statuses =
        requests.stream().map(CompletableFuture::join).map(Response::status).sorted().toList();

    assertThat(statuses).containsExactly(201, 409, 409, 409);
    assertThat(db.fetchCount(db.selectFrom("users").where("username = ?", username))).isEqualTo(1);
  }

  @Test
  void AC_F02_1_大文字小文字を問わずにログインでき_同じCookieで使い続けられる() {
    String username = newUsername();
    signup(browser(), username, PASSWORD);
    TestBrowser browser = browser();

    Response login = login(browser, username.toUpperCase(), PASSWORD);

    assertThat(login.status()).isEqualTo(200);
    assertThat(login.json().get("username").asString()).isEqualTo(username);
    // ブラウザを開き直したときと同じく、Cookie だけを持つ別の画面から使える
    assertThat(browser.copy().get("/api/me").status()).isEqualTo(200);
  }

  @Test
  void AC_F02_2_パスワード違いと登録のないユーザーIDは_同じ応答で断る() {
    String username = newUsername();
    signup(browser(), username, PASSWORD);

    Response wrongPassword = login(browser(), username, "wrong password");
    Response unknownUser = login(browser(), newUsername(), PASSWORD);
    Response withdrawn = login(browser(), withdrawnUser(), PASSWORD);

    for (Response response : List.of(wrongPassword, unknownUser, withdrawn)) {
      assertThat(response.status()).isEqualTo(401);
      assertThat(response.json().get("code").asString()).isEqualTo("BAD_CREDENTIALS");
    }
    assertThat(unknownUser.json().properties().stream().map(Map.Entry::getKey).sorted().toList())
        .isEqualTo(
            wrongPassword.json().properties().stream().map(Map.Entry::getKey).sorted().toList());
  }

  @Test
  void AC_F02_2_ユーザーIDかパスワードが入っていないログインも_同じ応答で断る() {
    String username = newUsername();
    signup(browser(), username, PASSWORD);

    List<Map<String, String>> bodies =
        List.of(Map.of(), Map.of("username", username), Map.of("password", PASSWORD));
    for (Map<String, String> body : bodies) {
      Response response = browser().post("/api/auth/login", body);
      assertThat(response.status()).isEqualTo(401);
      assertThat(response.json().get("code").asString()).isEqualTo("BAD_CREDENTIALS");
    }
  }

  @Test
  void AC_F02_2_決まりの外の入力のログインも_同じ応答で断る() {
    // 登録できない値は、どの人とも一致しない。DB（NUL 文字を受け付けない）や BCrypt（72バイトまで）に渡さずに断る
    String username = newUsername();
    signup(browser(), username, PASSWORD);
    List<Map<String, String>> bodies =
        List.of(
            Map.of("username", "ab\u0000cd", "password", PASSWORD),
            Map.of("username", username, "password", "あ".repeat(25)),
            Map.of("username", "x".repeat(1000), "password", PASSWORD));

    for (Map<String, String> body : bodies) {
      Response response = browser().post("/api/auth/login", body);
      assertThat(response.status()).isEqualTo(401);
      assertThat(response.json().get("code").asString()).isEqualTo("BAD_CREDENTIALS");
    }
  }

  @Test
  void AC_F02_1_ログインのCookieは_ブラウザを閉じても消えない期限つきにする() {
    // 期限のない Cookie は、ブラウザを閉じると消える。14日の期限はサーバーの側で数える（最後に使ってから）
    Response signup = signup(browser(), newUsername(), PASSWORD);

    String cookie =
        signup.raw().headers().allValues("Set-Cookie").stream()
            .filter(value -> value.startsWith("SESSION="))
            .findFirst()
            .orElseThrow();
    assertThat(cookie).contains("Max-Age=34560000").contains("HttpOnly").contains("SameSite=Lax");
  }

  private void failLogins(String username, int times) {
    for (int i = 0; i < times; i++) {
      assertThat(login(browser(), username, "wrong password").status())
          .as("%d回目", i + 1)
          .isEqualTo(401);
    }
  }

  @Test
  void AC_F05_1_4回失敗しても_5回目に正しければログインでき_回数は0に戻る() {
    String username = newUsername();
    signup(browser(), username, PASSWORD);
    failLogins(username, 4);

    assertThat(login(browser(), username, PASSWORD).status()).isEqualTo(200);

    failLogins(username, 4);
    assertThat(login(browser(), username, PASSWORD).status()).isEqualTo(200);
  }

  @Test
  void AC_F05_2_5回失敗すると_正しいパスワードでも429で断り_残りの秒数を返す() {
    String username = newUsername();
    signup(browser(), username, PASSWORD);
    failLogins(username, 5);

    Response locked = login(browser(), username.toUpperCase(), PASSWORD);

    assertThat(locked.status()).isEqualTo(429);
    assertThat(locked.json().get("code").asString()).isEqualTo("LOGIN_LOCKED");
    assertThat(Long.parseLong(locked.header("Retry-After"))).isBetween(1L, 900L);
  }

  @Test
  void AC_F05_2_登録のないユーザーIDも_同じように数えて止める() {
    String username = newUsername();
    failLogins(username, 5);

    assertThat(login(browser(), username, PASSWORD).status()).isEqualTo(429);
  }

  @Test
  void 形が決まりの外のユーザーIDは_数えずに断る() {
    // むだなキーを増やさないため（docs/redis.md 4章）
    String username = "ab-" + newUsername();
    failLogins(username, 6);

    assertThat(redis.keys("chat:login:*" + username.toLowerCase() + "*")).isEmpty();
  }

  @Test
  void AC_F05_4_止まっている間も_すでにログインしているブラウザは使い続けられる() {
    String username = newUsername();
    TestBrowser browser = browser();
    signup(browser, username, PASSWORD);
    failLogins(username, 5);

    assertThat(browser.get("/api/me").status()).isEqualTo(200);
  }

  private String withdrawnUser() {
    String username = newUsername();
    db.execute(
        "insert into users (username, display_name, deleted_at) values (?, ?, now())",
        username,
        username);
    return username;
  }

  @Test
  void AC_F02_3_ログアウトすると同じCookieでは使えず_ほかのブラウザは使い続けられる() {
    String username = newUsername();
    TestBrowser browser = browser();
    signup(browser, username, PASSWORD);
    TestBrowser stolen = browser.copy();
    TestBrowser other = browser();
    login(other, username, PASSWORD);

    Response logout = browser.post("/api/auth/logout");

    assertThat(logout.status()).isEqualTo(204);
    assertThat(browser.get("/api/me").status()).isEqualTo(401);
    assertThat(stolen.get("/api/me").status()).isEqualTo(401);
    assertThat(other.get("/api/me").status()).isEqualTo(200);
  }

  @Test
  void AC_F02_3_ログアウトすると_そのログインでつないだWebSocketが1秒以内に4401で閉じる() throws Exception {
    TestBrowser browser = browser();
    signup(browser, newUsername(), PASSWORD);
    try (var client = StompTestClient.connect(Connect.loggedIn(port, browser.cookie("SESSION")))) {
      client.subscribeEvents().awaitMessage("ready");

      browser.post("/api/auth/logout");

      assertThat(client.awaitClose(Duration.ofSeconds(1)).getCode()).isEqualTo(4401);
    }
  }

  @Test
  void ログインし直すと_ログインの状態を作り直し_前のログインでつないだWebSocketは4401で閉じる() throws Exception {
    // ID を付け替えるだけだと、つないでいる WebSocket は古い ID のまま残り、あとでログアウトしても閉じられない
    String username = newUsername();
    TestBrowser browser = browser();
    signup(browser, username, PASSWORD);
    String before = browser.cookie("SESSION");
    try (var client = StompTestClient.connect(Connect.loggedIn(port, before))) {
      client.subscribeEvents().awaitMessage("ready");

      login(browser, username, PASSWORD);

      assertThat(browser.cookie("SESSION")).isNotEqualTo(before);
      assertThat(client.awaitClose(Duration.ofSeconds(1)).getCode()).isEqualTo(4401);
    }
  }

  @Test
  void AC_C_1_ログインしていなければ_自分の情報とログアウトは401を返す() {
    TestBrowser browser = browser();

    for (Response response : List.of(browser.get("/api/me"), browser.post("/api/auth/logout"))) {
      assertThat(response.status()).isEqualTo(401);
      assertThat(response.header("Content-Type")).startsWith("application/problem+json");
      assertThat(response.json().get("code").asString()).isEqualTo("UNAUTHENTICATED");
    }
  }

  @Test
  void 初めて開いた画面で_CSRFの値をCookieで受け取れる() {
    TestBrowser browser = browser();

    browser.get("/api/me");

    assertThat(browser.cookie("XSRF-TOKEN")).isNotBlank();
  }

  @Test
  void CSRFの値がなければ_登録もログインも403で断る() {
    TestBrowser browser = browser();
    browser.get("/api/health");
    var body = Map.of("username", newUsername(), "password", PASSWORD);

    for (String path : List.of("/api/auth/signup", "/api/auth/login")) {
      Response response = browser.postWithoutCsrf(path, body);
      assertThat(response.status()).isEqualTo(403);
      assertThat(response.json().get("code").asString()).isEqualTo("CSRF");
    }
  }

  @Test
  void 読めない本文は_400で断る() {
    TestBrowser browser = browser();

    Response response = browser.post("/api/auth/signup", null);

    assertThat(response.status()).isEqualTo(400);
    assertThat(response.json().get("code").asString()).isEqualTo("VALIDATION_ERROR");
  }
}
