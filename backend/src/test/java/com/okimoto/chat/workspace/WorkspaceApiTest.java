package com.okimoto.chat.workspace;

import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;

import com.okimoto.chat.support.TestBrowser;
import com.okimoto.chat.support.TestBrowser.Response;
import com.okimoto.chat.support.TestWorkspaces;
import com.okimoto.chat.support.TestcontainersConfiguration;
import java.time.Duration;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicLong;
import org.jooq.DSLContext;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.SpringBootTest.WebEnvironment;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.context.annotation.Import;
import org.springframework.test.context.ActiveProfiles;
import tools.jackson.databind.JsonNode;

/** ワークスペースの作成と一覧（docs/api.md 2.2、docs/features.md F-10・F-13・F-26） */
@Import(TestcontainersConfiguration.class)
@SpringBootTest(webEnvironment = WebEnvironment.RANDOM_PORT)
@ActiveProfiles("test")
class WorkspaceApiTest {

  private static final AtomicLong NAMES = new AtomicLong();

  @LocalServerPort private int port;
  @Autowired private DSLContext db;

  private TestBrowser signedUp() {
    TestBrowser browser = new TestBrowser(port);
    String username = "w" + Long.toString(System.nanoTime(), 36) + NAMES.incrementAndGet();
    assertThat(
            browser
                .post("/api/auth/signup", Map.of("username", username, "password", "correct horse"))
                .status())
        .isEqualTo(201);
    return browser;
  }

  private long count(String sql, Object... bindings) {
    return ((Number) db.fetchValue(sql, bindings)).longValue();
  }

  private static long userId(TestBrowser browser) {
    return browser.get("/api/me").json().get("id").asLong();
  }

  private static Response create(TestBrowser browser, String name) {
    return browser.post("/api/workspaces", Map.of("name", name));
  }

  private static List<JsonNode> list(TestBrowser browser) {
    Response response = browser.get("/api/workspaces");
    assertThat(response.status()).isEqualTo(200);
    return response.json().valueStream().toList();
  }

  @Test
  void AC_F10_1_AC_F26_1_作ると_作った人がオーナーになり_generalができて作った人が入る() {
    TestBrowser browser = signedUp();
    long me = userId(browser);

    Response response = create(browser, "開発チーム");

    assertThat(response.status()).isEqualTo(201);
    JsonNode created = response.json();
    long id = created.get("id").asLong();
    long general = created.get("generalChannelId").asLong();
    assertThat(created.get("name").asString()).isEqualTo("開発チーム");
    assertThat(created.get("role").asString()).isEqualTo("owner");
    assertThat(db.fetchValue("SELECT owner_id FROM workspaces WHERE id = ?", id)).isEqualTo(me);
    // #general は、名前が general の公開のチャンネルで、作った人が入っている
    assertThat(
            db.fetchOne(
                    "SELECT ch.workspace_id, ch.name, ch.is_general, ch.is_private, c.kind"
                        + " FROM channels ch JOIN conversations c ON c.id = ch.conversation_id"
                        + " WHERE ch.conversation_id = ?",
                    general)
                .intoList())
        .containsExactly(id, "general", true, false, "channel");
    assertThat(
            db.fetchValue(
                "SELECT count(*) FROM conversation_members WHERE conversation_id = ? AND user_id = ?",
                general,
                me))
        .isEqualTo(1L);
  }

  @Test
  void AC_F10_2_名前が1文字と50文字なら作れ_前後の空白は除く() {
    TestBrowser browser = signedUp();

    Response one = create(browser, "  a  ");
    Response fifty = create(browser, "あ".repeat(50));

    assertThat(one.status()).isEqualTo(201);
    assertThat(one.json().get("name").asString()).isEqualTo("a");
    assertThat(fifty.status()).isEqualTo(201);
    assertThat(fifty.json().get("name").asString()).isEqualTo("あ".repeat(50));
  }

  @Test
  void AC_F10_2_空白だけ_51文字_改行を含む名前は_理由の400で作らない() {
    TestBrowser browser = signedUp();

    for (var entry :
        Map.of(" 　​", "REQUIRED", "a".repeat(51), "TOO_LONG", "a\nb", "INVALID_FORMAT")
            .entrySet()) {
      Response response = create(browser, entry.getKey());

      assertThat(response.status()).isEqualTo(400);
      assertThat(response.json().get("code").asString()).isEqualTo("VALIDATION_ERROR");
      assertThat(response.json().get("errors").toString())
          .isEqualTo("[{\"field\":\"name\",\"code\":\"" + entry.getValue() + "\"}]");
    }
    assertThat(list(browser)).isEmpty();
  }

  @Test
  void 名前を送らなければ_理由REQUIREDの400() {
    TestBrowser browser = signedUp();
    Map<String, Object> body = new HashMap<>();
    body.put("name", null);

    Response response = browser.post("/api/workspaces", body);

    assertThat(response.status()).isEqualTo(400);
    assertThat(response.json().get("errors").toString())
        .isEqualTo("[{\"field\":\"name\",\"code\":\"REQUIRED\"}]");
  }

  @Test
  void AC_F13_1_参加しているものだけが_参加した順に一覧に出る() {
    TestBrowser alice = signedUp();
    TestBrowser bob = signedUp();
    long first = create(alice, "一つ目").json().get("id").asLong();
    long second = create(alice, "二つ目").json().get("id").asLong();
    long bobs = create(bob, "ボブの").json().get("id").asLong();

    List<JsonNode> alices = list(alice);

    assertThat(alices).extracting(w -> w.get("id").asLong()).containsExactly(first, second);
    assertThat(alices.get(0).get("name").asString()).isEqualTo("一つ目");
    assertThat(alices.get(0).get("role").asString()).isEqualTo("owner");
    assertThat(alices.get(0).get("generalChannelId").asLong())
        .isEqualTo(
            db.fetchValue(
                "SELECT conversation_id FROM channels WHERE workspace_id = ? AND is_general",
                first));
    assertThat(list(bob)).extracting(w -> w.get("id").asLong()).containsExactly(bobs);
  }

  @Test
  void AC_F13_1_メンバーとして参加していれば_役割はmemberで出る() {
    TestBrowser alice = signedUp();
    TestBrowser bob = signedUp();
    long id = create(alice, "開発").json().get("id").asLong();
    TestWorkspaces.join(db, id, userId(bob));

    List<JsonNode> bobs = list(bob);

    assertThat(bobs).extracting(w -> w.get("id").asLong()).containsExactly(id);
    assertThat(bobs.get(0).get("role").asString()).isEqualTo("member");
  }

  @Test
  void 退会した人が作ろうとすると_401で何も作らない() {
    // 退会でログインを消せなかったときと同じ状態を作る
    TestBrowser browser = signedUp();
    long me = userId(browser);
    long before = count("SELECT count(*) FROM workspaces");
    db.execute("update users set deleted_at = now(), password_hash = null where id = ?", me);

    Response response = create(browser, "開発");

    assertThat(response.status()).isEqualTo(401);
    assertThat(count("SELECT count(*) FROM workspaces")).isEqualTo(before);
  }

  @Test
  void 退会の途中に作ろうとすると_退会の確定を待ち_401で何も作らない() throws Exception {
    // 退会と同じく、人の行を FOR UPDATE で押さえた接続を、別のスレッドで開いておく
    TestBrowser browser = signedUp();
    long me = userId(browser);
    long before = count("SELECT count(*) FROM workspaces");
    CountDownLatch locked = new CountDownLatch(1);
    CountDownLatch release = new CountDownLatch(1);
    CompletableFuture<Void> withdrawal =
        CompletableFuture.runAsync(() ->
            db.transaction(configuration -> {
              DSLContext tx = configuration.dsl();
              tx.execute("SELECT 1 FROM users WHERE id = ? FOR UPDATE", me);
              tx.execute(
                  "update users set deleted_at = now(), password_hash = null where id = ?", me);
              locked.countDown();
              release.await();
            }));
    assertThat(locked.await(10, TimeUnit.SECONDS)).isTrue();

    CompletableFuture<Response> creation =
        CompletableFuture.supplyAsync(() -> create(browser, "開発"));
    // 作成が、人の行のロックを待っている（FOR SHARE で押さえようとしている）
    await()
        .atMost(Duration.ofSeconds(10))
        .until(() ->
            count(
                    "SELECT count(*) FROM pg_stat_activity"
                        + " WHERE wait_event_type = 'Lock' AND query LIKE '%for share%'")
                > 0);
    release.countDown();
    withdrawal.get(10, TimeUnit.SECONDS);

    assertThat(creation.get(10, TimeUnit.SECONDS).status()).isEqualTo(401);
    assertThat(count("SELECT count(*) FROM workspaces")).isEqualTo(before);
  }

  @Test
  void AC_C_1_ログインしていなければ_一覧も作成も401() {
    TestBrowser browser = new TestBrowser(port);
    browser.get("/api/me");

    for (Response response : List.of(browser.get("/api/workspaces"), create(browser, "開発"))) {
      assertThat(response.status()).isEqualTo(401);
      assertThat(response.json().get("code").asString()).isEqualTo("UNAUTHENTICATED");
    }
  }
}
