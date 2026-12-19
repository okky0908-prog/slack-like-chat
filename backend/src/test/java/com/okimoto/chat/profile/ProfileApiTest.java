package com.okimoto.chat.profile;

import static com.okimoto.chat.jooq.Tables.USERS;
import static org.assertj.core.api.Assertions.assertThat;

import com.okimoto.chat.profile.redis.ProfileCache;
import com.okimoto.chat.support.TestBrowser;
import com.okimoto.chat.support.TestBrowser.Response;
import com.okimoto.chat.support.TestcontainersConfiguration;
import java.time.OffsetDateTime;
import java.util.Map;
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

/** プロフィールの変更（docs/api.md 2.1 の PATCH /api/me、docs/features.md F-03） */
@Import(TestcontainersConfiguration.class)
@SpringBootTest(webEnvironment = WebEnvironment.RANDOM_PORT)
@ActiveProfiles("test")
class ProfileApiTest {

  private static final AtomicLong NAMES = new AtomicLong();

  @LocalServerPort private int port;
  @Autowired private DSLContext db;
  @Autowired private StringRedisTemplate redis;

  /** 登録して、ログインしたブラウザ */
  private TestBrowser signedUp() {
    TestBrowser browser = new TestBrowser(port);
    String username = "p" + Long.toString(System.nanoTime(), 36) + NAMES.incrementAndGet();
    Response signup =
        browser.post("/api/auth/signup", Map.of("username", username, "password", "correct horse"));
    assertThat(signup.status()).isEqualTo(201);
    return browser;
  }

  @Test
  void AC_F03_2_表示名1文字とステータス100文字は保存でき_次に読むと変わっている() {
    TestBrowser browser = signedUp();

    Response response =
        browser.patch("/api/me", Map.of("displayName", "a", "statusText", "s".repeat(100)));

    assertThat(response.status()).isEqualTo(200);
    assertThat(response.json().get("displayName").asString()).isEqualTo("a");
    Response me = browser.get("/api/me");
    assertThat(me.json().get("displayName").asString()).isEqualTo("a");
    assertThat(me.json().get("statusText").asString()).isEqualTo("s".repeat(100));
  }

  @Test
  void AC_F03_2_表示名30文字とステータス0文字は保存できる() {
    TestBrowser browser = signedUp();
    browser.patch("/api/me", Map.of("statusText", "会議中"));

    Response response =
        browser.patch("/api/me", Map.of("displayName", "あ".repeat(30), "statusText", ""));

    assertThat(response.status()).isEqualTo(200);
    Response me = browser.get("/api/me");
    assertThat(me.json().get("displayName").asString()).isEqualTo("あ".repeat(30));
    assertThat(me.json().get("statusText").asString()).isEmpty();
  }

  @Test
  void AC_F03_2_決まりの外は項目ごとの理由を400で返し_どちらも保存しない() {
    TestBrowser browser = signedUp();
    String before = browser.get("/api/me").json().get("displayName").asString();

    Response response =
        browser.patch(
            "/api/me", Map.of("displayName", "a".repeat(31), "statusText", "s".repeat(101)));

    assertThat(response.status()).isEqualTo(400);
    assertThat(response.json().get("code").asString()).isEqualTo("VALIDATION_ERROR");
    assertThat(response.json().get("errors").toString())
        .isEqualTo(
            "[{\"field\":\"displayName\",\"code\":\"TOO_LONG\"},"
                + "{\"field\":\"statusText\",\"code\":\"TOO_LONG\"}]");
    Response me = browser.get("/api/me");
    assertThat(me.json().get("displayName").asString()).isEqualTo(before);
    assertThat(me.json().get("statusText").asString()).isEmpty();
  }

  @Test
  void 送った項目だけを変え_ほかは残す() {
    TestBrowser browser = signedUp();
    browser.patch("/api/me", Map.of("displayName", "山田", "statusText", "在宅"));

    Response response = browser.patch("/api/me", Map.of("statusText", "外出中"));

    assertThat(response.status()).isEqualTo(200);
    Response me = browser.get("/api/me");
    assertThat(me.json().get("displayName").asString()).isEqualTo("山田");
    assertThat(me.json().get("statusText").asString()).isEqualTo("外出中");
  }

  @Test
  void CSRFの値がなければ403で断り_変えない() {
    TestBrowser browser = signedUp();
    String before = browser.get("/api/me").json().get("displayName").asString();

    Response response = browser.patchWithoutCsrf("/api/me", Map.of("displayName", "盗まれた"));

    assertThat(response.status()).isEqualTo(403);
    assertThat(response.json().get("code").asString()).isEqualTo("CSRF");
    assertThat(browser.get("/api/me").json().get("displayName").asString()).isEqualTo(before);
  }

  @Test
  void ログインしていなければ401で断る() {
    Response response = new TestBrowser(port).patch("/api/me", Map.of("displayName", "誰か"));

    assertThat(response.status()).isEqualTo(401);
    assertThat(response.json().get("code").asString()).isEqualTo("UNAUTHENTICATED");
  }

  @Test
  void 退会した人は_ログインの状態が残っていても読めず変えられない() {
    TestBrowser browser = signedUp();
    long id = browser.get("/api/me").json().get("id").asLong();
    // 退会の API は段階1 の6本目。ここでは DB を直接、退会したときの形にする。
    // キャッシュは、退会の API が新しい値で上書きする。ここでは消して、DB から読み直させる
    db.update(USERS)
        .set(USERS.PASSWORD_HASH, (String) null)
        .set(USERS.DELETED_AT, OffsetDateTime.now())
        .where(USERS.ID.eq(id))
        .execute();
    redis.delete(ProfileCache.key(id));

    assertThat(browser.patch("/api/me", Map.of("displayName", "戻ってきた")).status()).isEqualTo(401);
    assertThat(browser.get("/api/me").status()).isEqualTo(401);
  }
}
