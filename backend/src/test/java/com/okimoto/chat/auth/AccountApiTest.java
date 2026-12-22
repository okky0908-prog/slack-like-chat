package com.okimoto.chat.auth;

import static com.okimoto.chat.jooq.Tables.USERS;
import static org.assertj.core.api.Assertions.assertThat;

import com.okimoto.chat.common.repository.FileDeletionRepository;
import com.okimoto.chat.profile.service.ProfileService;
import com.okimoto.chat.support.StompTestClient;
import com.okimoto.chat.support.StompTestClient.Connect;
import com.okimoto.chat.support.TestBrowser;
import com.okimoto.chat.support.TestBrowser.FilePart;
import com.okimoto.chat.support.TestBrowser.Response;
import com.okimoto.chat.support.TestWorkspaces;
import com.okimoto.chat.support.TestcontainersConfiguration;
import java.time.Duration;
import java.util.Arrays;
import java.util.Map;
import java.util.concurrent.atomic.AtomicLong;
import org.jooq.DSLContext;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.SpringBootTest.WebEnvironment;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.context.annotation.Import;
import org.springframework.test.context.ActiveProfiles;

/** パスワードの変更と退会（docs/api.md 2.1、docs/features.md F-04・F-05） */
@Import(TestcontainersConfiguration.class)
@SpringBootTest(webEnvironment = WebEnvironment.RANDOM_PORT)
@ActiveProfiles("test")
class AccountApiTest {

  private static final AtomicLong NAMES = new AtomicLong();
  private static final String PASSWORD = "correct horse";
  private static final String NEW_PASSWORD = "battery staple";

  @LocalServerPort private int port;
  @Autowired private DSLContext db;
  @Autowired private FileDeletionRepository deletions;
  @Autowired private ProfileService profiles;

  /** 登録した人。同じ人で、別のブラウザからもログインできる */
  private record User(String username, TestBrowser browser) {}

  private User signedUp() {
    String username = "c" + Long.toString(System.nanoTime(), 36) + NAMES.incrementAndGet();
    TestBrowser browser = new TestBrowser(port);
    assertThat(
            browser
                .post("/api/auth/signup", Map.of("username", username, "password", PASSWORD))
                .status())
        .isEqualTo(201);
    return new User(username, browser);
  }

  private Response login(String username, String password) {
    return new TestBrowser(port)
        .post("/api/auth/login", Map.of("username", username, "password", password));
  }

  /** 別のブラウザでログインする */
  private TestBrowser anotherBrowser(User user) {
    TestBrowser other = new TestBrowser(port);
    assertThat(
            other
                .post("/api/auth/login", Map.of("username", user.username(), "password", PASSWORD))
                .status())
        .isEqualTo(200);
    return other;
  }

  private static Response changePassword(TestBrowser browser, String current, String next) {
    return browser.put("/api/me/password", Map.of("currentPassword", current, "newPassword", next));
  }

  private static Response withdraw(TestBrowser browser, String password) {
    return browser.post("/api/me/withdrawal", Map.of("password", password));
  }

  private static long createWorkspace(TestBrowser browser, String name) {
    Response response = browser.post("/api/workspaces", Map.of("name", name));
    assertThat(response.status()).isEqualTo(201);
    return response.json().get("id").asLong();
  }

  private static long userId(TestBrowser browser) {
    return browser.get("/api/me").json().get("id").asLong();
  }

  private static void assertCode(Response response, int status, String code) {
    assertThat(response.status()).isEqualTo(status);
    assertThat(response.json().get("code").asString()).isEqualTo(code);
  }

  // ---- パスワードの変更 ----

  @Test
  void AC_F04_1_今のパスワードが正しければ変えられ_次から新しいパスワードだけでログインできる() {
    User user = signedUp();

    Response response = changePassword(user.browser(), PASSWORD, NEW_PASSWORD);

    assertThat(response.status()).isEqualTo(204);
    assertCode(login(user.username(), PASSWORD), 401, "BAD_CREDENTIALS");
    assertThat(login(user.username(), NEW_PASSWORD).status()).isEqualTo(200);
  }

  @Test
  void AC_F04_2_変えたブラウザは使い続けられ_ほかのブラウザは使えなくなる() {
    User user = signedUp();
    TestBrowser other = anotherBrowser(user);

    changePassword(user.browser(), PASSWORD, NEW_PASSWORD);

    assertThat(user.browser().get("/api/me").status()).isEqualTo(200);
    assertThat(other.get("/api/me").status()).isEqualTo(401);
  }

  @Test
  void AC_F04_2_ほかのブラウザでつないだWebSocketは_1秒以内に4401で閉じる() throws Exception {
    User user = signedUp();
    TestBrowser other = anotherBrowser(user);
    try (var client = StompTestClient.connect(Connect.loggedIn(port, other.cookie("SESSION")))) {
      client.subscribeEvents().awaitMessage("ready");

      changePassword(user.browser(), PASSWORD, NEW_PASSWORD);

      assertThat(client.awaitClose(Duration.ofSeconds(1)).getCode()).isEqualTo(4401);
    }
  }

  @Test
  void AC_F04_3_今のパスワードが違うと_400で断り_変えない() {
    User user = signedUp();
    TestBrowser other = anotherBrowser(user);

    Response response = changePassword(user.browser(), "wrong password", NEW_PASSWORD);

    assertCode(response, 400, "WRONG_PASSWORD");
    assertThat(login(user.username(), PASSWORD).status()).isEqualTo(200);
    assertThat(other.get("/api/me").status()).isEqualTo(200);
  }

  @Test
  void 新しいパスワードが決まりの外なら_項目ごとの理由を400で返し_数えない() {
    User user = signedUp();

    for (int i = 0; i < 5; i++) {
      Response response = changePassword(user.browser(), PASSWORD, "short");
      assertCode(response, 400, "VALIDATION_ERROR");
      assertThat(response.json().get("errors").toString())
          .isEqualTo("[{\"field\":\"newPassword\",\"code\":\"TOO_SHORT\"}]");
    }

    // 今のパスワードを確かめていないので、失敗に数えない
    assertThat(login(user.username(), PASSWORD).status()).isEqualTo(200);
  }

  @Test
  void 今のパスワードが入っていなければ_項目の理由を400で返す() {
    User user = signedUp();

    Response response =
        user.browser().put("/api/me/password", Map.of("newPassword", "a".repeat(73)));

    assertCode(response, 400, "VALIDATION_ERROR");
    assertThat(response.json().get("errors").toString())
        .isEqualTo(
            "[{\"field\":\"currentPassword\",\"code\":\"REQUIRED\"},"
                + "{\"field\":\"newPassword\",\"code\":\"TOO_LONG\"}]");
  }

  @Test
  void AC_F05_5_今のパスワードの確認の失敗も数え_5回で変更もログインも止める() {
    User user = signedUp();
    // ログインの失敗と、パスワードの変更の失敗を、同じ回数に数える
    for (int i = 0; i < 3; i++) {
      assertThat(login(user.username(), "wrong password").status()).isEqualTo(401);
    }
    for (int i = 0; i < 2; i++) {
      assertCode(
          changePassword(user.browser(), "wrong password", NEW_PASSWORD), 400, "WRONG_PASSWORD");
    }

    Response locked = changePassword(user.browser(), PASSWORD, NEW_PASSWORD);

    assertCode(locked, 429, "LOGIN_LOCKED");
    assertThat(Long.parseLong(locked.header("Retry-After"))).isBetween(1L, 900L);
    assertCode(login(user.username(), PASSWORD), 429, "LOGIN_LOCKED");
    // 止まっている間も、このブラウザのほかの操作は使える（AC-F05-4）
    assertThat(user.browser().get("/api/me").status()).isEqualTo(200);
  }

  @Test
  void AC_F05_5_今のパスワードが正しければ_失敗の回数は0に戻る() {
    User user = signedUp();
    for (int i = 0; i < 4; i++) {
      assertThat(login(user.username(), "wrong password").status()).isEqualTo(401);
    }

    assertThat(changePassword(user.browser(), PASSWORD, NEW_PASSWORD).status()).isEqualTo(204);

    for (int i = 0; i < 4; i++) {
      assertThat(login(user.username(), "wrong password").status()).isEqualTo(401);
    }
    assertThat(login(user.username(), NEW_PASSWORD).status()).isEqualTo(200);
  }

  // ---- 退会 ----

  @Test
  void AC_F04_5_退会すると_すべてのブラウザで使えなくなり_ログインも同じIDでの登録もできない() {
    User user = signedUp();
    TestBrowser other = anotherBrowser(user);

    Response response = withdraw(user.browser(), PASSWORD);

    assertThat(response.status()).isEqualTo(204);
    assertThat(user.browser().get("/api/me").status()).isEqualTo(401);
    assertThat(other.get("/api/me").status()).isEqualTo(401);
    assertCode(login(user.username(), PASSWORD), 401, "BAD_CREDENTIALS");
    assertCode(
        new TestBrowser(port)
            .post("/api/auth/signup", Map.of("username", user.username(), "password", PASSWORD)),
        409,
        "USERNAME_TAKEN");
  }

  @Test
  void AC_F04_5_退会したら_つないでいたWebSocketは1秒以内に4401で閉じる() throws Exception {
    User user = signedUp();
    TestBrowser other = anotherBrowser(user);
    try (var client = StompTestClient.connect(Connect.loggedIn(port, other.cookie("SESSION")))) {
      client.subscribeEvents().awaitMessage("ready");

      withdraw(user.browser(), PASSWORD);

      assertThat(client.awaitClose(Duration.ofSeconds(1)).getCode()).isEqualTo(4401);
    }
  }

  @Test
  void AC_F04_5_退会すると_パスワードとプロフィールを消し_アバターは消す予定表に入れる() {
    User user = signedUp();
    long id = userId(user.browser());
    user.browser().patch("/api/me", Map.of("displayName", "本名", "statusText", "連絡先"));
    byte[] png = Arrays.copyOf(new byte[] {(byte) 0x89, 'P', 'N', 'G', 0x0D, 0x0A, 0x1A, 0x0A}, 64);
    assertThat(
            user.browser()
                .putFile("/api/me/avatar", "file", new FilePart("me.png", "image/png", png))
                .status())
        .isEqualTo(200);
    String avatarKey =
        db.select(USERS.AVATAR_KEY).from(USERS).where(USERS.ID.eq(id)).fetchOne().value1();

    withdraw(user.browser(), PASSWORD);

    var row = db.selectFrom(USERS).where(USERS.ID.eq(id)).fetchOne();
    assertThat(row.getPasswordHash()).isNull();
    assertThat(row.getDeletedAt()).isNotNull();
    // 表示名は空にできない（1文字以上）ので、初めの値（ユーザーID）に戻す。画面には「退会したユーザー」と出す
    assertThat(row.getDisplayName()).isEqualTo(user.username());
    assertThat(row.getStatusText()).isEmpty();
    assertThat(row.getAvatarKey()).isNull();
    assertThat(deletions.contains(avatarKey)).isTrue();
    // キャッシュも、退会した人として上書きする（投稿の一覧で「退会したユーザー」と出すため）
    var cached = profiles.profile(id).orElseThrow();
    assertThat(cached.deleted()).isTrue();
    assertThat(cached.displayName()).isEqualTo(user.username());
  }

  @Test
  void AC_F04_5_ログインが残りキャッシュが古いままでも_退会した人の自分の情報は401() {
    // 退会でログインもキャッシュも直せなかった（Valkey に書けなかった）ときと同じ状態を作る
    User user = signedUp();
    long id = userId(user.browser());
    profiles.profile(id);
    db.execute("update users set deleted_at = now(), password_hash = null where id = ?", id);

    assertThat(user.browser().get("/api/me").status()).isEqualTo(401);
  }

  @Test
  void AC_F04_4_オーナーのワークスペースがあると_退会の前の確認に出て_退会は409で断り_退会しない() {
    User user = signedUp();
    long owned = createWorkspace(user.browser(), "開発");
    createWorkspace(signedUp().browser(), "ほかの人の");

    Response check = user.browser().get("/api/me/withdrawal");
    Response response = withdraw(user.browser(), PASSWORD);

    assertThat(check.status()).isEqualTo(200);
    assertThat(check.json().get("ownedWorkspaces").toString())
        .isEqualTo("[{\"id\":" + owned + ",\"name\":\"開発\"}]");
    assertCode(response, 409, "OWNER_MUST_TRANSFER");
    assertThat(user.browser().get("/api/me").status()).isEqualTo(200);
    assertThat(login(user.username(), PASSWORD).status()).isEqualTo(200);
  }

  @Test
  void オーナーのワークスペースがなければ_退会の前の確認は空() {
    User user = signedUp();

    Response check = user.browser().get("/api/me/withdrawal");

    assertThat(check.status()).isEqualTo(200);
    assertThat(check.json().get("ownedWorkspaces").toString()).isEqualTo("[]");
  }

  @Test
  void AC_F04_5_退会すると_メンバーとして参加しているワークスペースとチャンネルから抜ける() {
    User owner = signedUp();
    User member = signedUp();
    long workspace = createWorkspace(owner.browser(), "開発");
    long memberId = userId(member.browser());
    TestWorkspaces.join(owner.browser(), workspace, member.browser());

    assertThat(withdraw(member.browser(), PASSWORD).status()).isEqualTo(204);

    assertThat(db.fetchValue("SELECT count(*) FROM workspace_members WHERE user_id = ?", memberId))
        .isEqualTo(0L);
    assertThat(
            db.fetchValue("SELECT count(*) FROM conversation_members WHERE user_id = ?", memberId))
        .isEqualTo(0L);
    // オーナーは残る
    assertThat(
            db.fetchValue(
                "SELECT count(*) FROM workspace_members WHERE workspace_id = ?", workspace))
        .isEqualTo(1L);
  }

  @Test
  void AC_F04_3_パスワードが違うと_400で断り_退会しない() {
    User user = signedUp();

    assertCode(withdraw(user.browser(), "wrong password"), 400, "WRONG_PASSWORD");

    assertThat(user.browser().get("/api/me").status()).isEqualTo(200);
    assertThat(login(user.username(), PASSWORD).status()).isEqualTo(200);
  }

  @Test
  void 退会のパスワードが入っていなければ_項目の理由を400で返す() {
    User user = signedUp();

    Response response = user.browser().post("/api/me/withdrawal", Map.of());

    assertCode(response, 400, "VALIDATION_ERROR");
    assertThat(response.json().get("errors").toString())
        .isEqualTo("[{\"field\":\"password\",\"code\":\"REQUIRED\"}]");
  }

  @Test
  void AC_F05_5_退会のパスワードの失敗も数え_止まっている間は退会もできない() {
    User user = signedUp();
    for (int i = 0; i < 5; i++) {
      assertCode(withdraw(user.browser(), "wrong password"), 400, "WRONG_PASSWORD");
    }

    assertCode(withdraw(user.browser(), PASSWORD), 429, "LOGIN_LOCKED");
    assertThat(user.browser().get("/api/me").status()).isEqualTo(200);
  }

  // ---- 共通 ----

  @Test
  void AC_C_1_ログインしていなければ_401を返す() {
    TestBrowser browser = new TestBrowser(port);

    assertThat(changePassword(browser, PASSWORD, NEW_PASSWORD).status()).isEqualTo(401);
    assertThat(withdraw(browser, PASSWORD).status()).isEqualTo(401);
  }

  @Test
  void CSRFの値がなければ_403で断る() {
    User user = signedUp();

    assertThat(
            user.browser()
                .postWithoutCsrf("/api/me/withdrawal", Map.of("password", PASSWORD))
                .status())
        .isEqualTo(403);
    assertThat(user.browser().get("/api/me").status()).isEqualTo(200);
  }
}
