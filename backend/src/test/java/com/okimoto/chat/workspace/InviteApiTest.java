package com.okimoto.chat.workspace;

import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;

import com.okimoto.chat.support.TestBrowser;
import com.okimoto.chat.support.TestBrowser.Response;
import com.okimoto.chat.support.TestClock;
import com.okimoto.chat.support.TestcontainersConfiguration;
import java.time.Duration;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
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

/** 招待リンクの発行と承諾（docs/api.md 2.2、docs/features.md F-11・F-12） */
@Import({TestcontainersConfiguration.class, TestClock.Config.class})
@SpringBootTest(webEnvironment = WebEnvironment.RANDOM_PORT)
@ActiveProfiles("test")
class InviteApiTest {

  private static final AtomicLong NAMES = new AtomicLong();
  private static final Duration VALID_FOR = Duration.ofDays(7);

  @LocalServerPort private int port;
  @Autowired private DSLContext db;
  @Autowired private TestClock clock;

  private TestBrowser signedUp() {
    TestBrowser browser = new TestBrowser(port);
    String username = "i" + Long.toString(System.nanoTime(), 36) + NAMES.incrementAndGet();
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

  private static long createWorkspace(TestBrowser owner, String name) {
    Response response = owner.post("/api/workspaces", Map.of("name", name));
    assertThat(response.status()).isEqualTo(201);
    return response.json().get("id").asLong();
  }

  private static String invitePath(long workspaceId) {
    return "/api/workspaces/" + workspaceId + "/invite";
  }

  private static Response issue(TestBrowser browser, long workspaceId) {
    return browser.post(invitePath(workspaceId));
  }

  private static String token(TestBrowser owner, long workspaceId) {
    Response response = issue(owner, workspaceId);
    assertThat(response.status()).isEqualTo(200);
    return response.json().get("token").asString();
  }

  private static Response preview(TestBrowser browser, String token) {
    return browser.get("/api/invites/" + token);
  }

  private static Response accept(TestBrowser browser, String token) {
    return browser.post("/api/invites/" + token + "/acceptance");
  }

  private long memberRows(long workspaceId, long userId) {
    return count(
        "SELECT count(*) FROM workspace_members WHERE workspace_id = ? AND user_id = ?",
        workspaceId,
        userId);
  }

  private long generalRows(long workspaceId, long userId) {
    return count(
        "SELECT count(*) FROM conversation_members cm"
            + " JOIN channels ch ON ch.conversation_id = cm.conversation_id"
            + " WHERE ch.workspace_id = ? AND ch.is_general AND cm.user_id = ?",
        workspaceId,
        userId);
  }

  private static void assertNotFound(Response response, String workspaceName) {
    assertThat(response.status()).isEqualTo(404);
    assertThat(response.json().get("code").asString()).isEqualTo("NOT_FOUND");
    assertThat(response.body()).doesNotContain(workspaceName);
  }

  @Test
  void AC_F11_1_オーナーは発行でき_見直すと同じリンクと7日後の期限が出る() {
    TestBrowser owner = signedUp();
    long workspace = createWorkspace(owner, "開発");
    Instant issuedAt = clock.instant();

    Response issued = issue(owner, workspace);
    Response seen = owner.get(invitePath(workspace));

    assertThat(issued.status()).isEqualTo(200);
    String token = issued.json().get("token").asString();
    // 256ビットの乱数を、URL に使える Base64 で書いたもの（docs/api.md 2.2）
    assertThat(token).matches("[A-Za-z0-9_-]{43}");
    assertThat(Instant.parse(issued.json().get("expiresAt").asString()))
        .isEqualTo(issuedAt.plus(VALID_FOR).truncatedTo(ChronoUnit.MICROS));
    assertThat(seen.status()).isEqualTo(200);
    assertThat(seen.json()).isEqualTo(issued.json());
  }

  @Test
  void AC_F11_1_発行していなければ_見ても何もない() {
    TestBrowser owner = signedUp();
    long workspace = createWorkspace(owner, "開発");

    assertThat(owner.get(invitePath(workspace)).status()).isEqualTo(204);
  }

  @Test
  void AC_F11_1_メンバーは見る_発行し直す_無効にするのどれも403で_リンクは変わらない() {
    TestBrowser owner = signedUp();
    TestBrowser member = signedUp();
    long workspace = createWorkspace(owner, "開発");
    String token = token(owner, workspace);
    assertThat(accept(member, token).status()).isEqualTo(200);

    for (Response response :
        List.of(
            member.get(invitePath(workspace)),
            issue(member, workspace),
            member.delete(invitePath(workspace)))) {
      assertThat(response.status()).isEqualTo(403);
      assertThat(response.json().get("code").asString()).isEqualTo("FORBIDDEN");
    }
    assertThat(owner.get(invitePath(workspace)).json().get("token").asString()).isEqualTo(token);
  }

  @Test
  void メンバーでない人とないワークスペースには_見る_発行し直す_無効にするのどれも404() {
    TestBrowser owner = signedUp();
    TestBrowser stranger = signedUp();
    long workspace = createWorkspace(owner, "開発");
    String token = token(owner, workspace);

    for (long id : new long[] {workspace, Long.MAX_VALUE}) {
      for (Response response :
          List.of(
              stranger.get(invitePath(id)), issue(stranger, id), stranger.delete(invitePath(id)))) {
        assertNotFound(response, "開発");
      }
    }
    assertThat(owner.get(invitePath(workspace)).json().get("token").asString()).isEqualTo(token);
  }

  @Test
  void AC_F11_2_発行から7日になる直前は使え_7日ちょうどで使えない() {
    TestBrowser owner = signedUp();
    TestBrowser early = signedUp();
    TestBrowser late = signedUp();
    long workspace = createWorkspace(owner, "期限");
    String token = token(owner, workspace);

    clock.advance(VALID_FOR.minusSeconds(1));
    assertThat(preview(early, token).status()).isEqualTo(200);
    assertThat(accept(early, token).status()).isEqualTo(200);

    clock.advance(Duration.ofSeconds(1));
    assertNotFound(preview(late, token), "期限");
    assertNotFound(accept(late, token), "期限");
    assertThat(memberRows(workspace, userId(late))).isZero();
    // 期限の切れたリンクは、オーナーにも「ない」と見せる（画面は「発行する」を出す）
    assertThat(owner.get(invitePath(workspace)).status()).isEqualTo(204);
  }

  @Test
  void AC_F11_3_発行し直すと_前のリンクは使えず_新しいリンクは使える() {
    TestBrowser owner = signedUp();
    TestBrowser joiner = signedUp();
    long workspace = createWorkspace(owner, "発行し直し");
    String before = token(owner, workspace);

    String after = token(owner, workspace);

    assertThat(after).isNotEqualTo(before);
    assertNotFound(accept(joiner, before), "発行し直し");
    assertThat(owner.get(invitePath(workspace)).json().get("token").asString()).isEqualTo(after);
    assertThat(accept(joiner, after).status()).isEqualTo(200);
  }

  @Test
  void AC_F11_3_無効にすると_前のリンクは使えず_オーナーにもリンクはない() {
    TestBrowser owner = signedUp();
    TestBrowser joiner = signedUp();
    long workspace = createWorkspace(owner, "無効");
    String token = token(owner, workspace);

    assertThat(owner.delete(invitePath(workspace)).status()).isEqualTo(204);

    assertNotFound(preview(joiner, token), "無効");
    assertNotFound(accept(joiner, token), "無効");
    assertThat(owner.get(invitePath(workspace)).status()).isEqualTo(204);
    // リンクがないときに無効にしても、同じ結果になる
    assertThat(owner.delete(invitePath(workspace)).status()).isEqualTo(204);
  }

  @Test
  void AC_F12_4_でたらめなリンクも_期限切れや無効と同じ404になる() {
    TestBrowser browser = signedUp();
    String random = "A".repeat(43);

    assertNotFound(preview(browser, random), "開発");
    assertNotFound(accept(browser, random), "開発");
    assertNotFound(preview(new TestBrowser(port), random), "開発");
  }

  @Test
  void リンクを開くと_ログインしていなくても_名前とメンバーの数が分かる() {
    TestBrowser owner = signedUp();
    long workspace = createWorkspace(owner, "公開の確認");
    String token = token(owner, workspace);

    JsonNode preview = preview(new TestBrowser(port), token).json();

    assertThat(preview.get("workspaceId").asLong()).isEqualTo(workspace);
    assertThat(preview.get("name").asString()).isEqualTo("公開の確認");
    assertThat(preview.get("memberCount").asLong()).isEqualTo(1);
    // ログインしていなければ、参加済みかは分からない
    assertThat(preview.get("joined").isNull()).isTrue();
  }

  @Test
  void リンクを開くと_ログインしていれば参加済みかも分かる() {
    TestBrowser owner = signedUp();
    TestBrowser joiner = signedUp();
    long workspace = createWorkspace(owner, "開発");
    String token = token(owner, workspace);

    assertThat(preview(joiner, token).json().get("joined").asBoolean()).isFalse();
    assertThat(preview(owner, token).json().get("joined").asBoolean()).isTrue();
  }

  @Test
  void AC_F12_1_AC_F26_1_参加すると_メンバーとして一覧に出て_generalに入り_メンバーの数が増える() {
    TestBrowser owner = signedUp();
    TestBrowser joiner = signedUp();
    long workspace = createWorkspace(owner, "開発");
    String token = token(owner, workspace);

    Response accepted = accept(joiner, token);

    assertThat(accepted.status()).isEqualTo(200);
    JsonNode joined = accepted.json();
    assertThat(joined.get("id").asLong()).isEqualTo(workspace);
    assertThat(joined.get("name").asString()).isEqualTo("開発");
    assertThat(joined.get("role").asString()).isEqualTo("member");
    assertThat(joined.get("generalChannelId").asLong())
        .isEqualTo(
            count(
                "SELECT conversation_id FROM channels WHERE workspace_id = ? AND is_general",
                workspace));
    assertThat(joiner.get("/api/workspaces").json().get(0)).isEqualTo(joined);
    assertThat(generalRows(workspace, userId(joiner))).isEqualTo(1);
    assertThat(preview(owner, token).json().get("memberCount").asLong()).isEqualTo(2);
  }

  @Test
  void AC_F13_1_一覧は参加した順で_先に作られたワークスペースでも_あとから参加すればあとに出る() {
    TestBrowser alice = signedUp();
    TestBrowser bob = signedUp();
    long older = createWorkspace(alice, "先に作られた");
    long first = createWorkspace(bob, "1つ目");
    String token = token(alice, older);
    assertThat(accept(bob, token).status()).isEqualTo(200);
    long third = createWorkspace(bob, "3つ目");

    List<Long> ids = new ArrayList<>();
    bob.get("/api/workspaces").json().forEach(w -> ids.add(w.get("id").asLong()));

    assertThat(ids).containsExactly(first, older, third);
  }

  @Test
  void AC_F12_3_参加済みの人がもう一度参加しても_二重にならず_同じワークスペースを返す() {
    TestBrowser owner = signedUp();
    TestBrowser joiner = signedUp();
    long workspace = createWorkspace(owner, "開発");
    String token = token(owner, workspace);
    JsonNode first = accept(joiner, token).json();

    Response again = accept(joiner, token);
    Response byOwner = accept(owner, token);

    assertThat(again.status()).isEqualTo(200);
    assertThat(again.json()).isEqualTo(first);
    assertThat(byOwner.status()).isEqualTo(200);
    assertThat(byOwner.json().get("role").asString()).isEqualTo("owner");
    assertThat(memberRows(workspace, userId(joiner))).isEqualTo(1);
    assertThat(generalRows(workspace, userId(joiner))).isEqualTo(1);
    assertThat(generalRows(workspace, userId(owner))).isEqualTo(1);
  }

  @Test
  void AC_F12_3_同じ人が同時に参加しても_二重にならない() throws Exception {
    // もう1つの参加と同じく、メンバーと #general の参加の行を足して、確定していない接続を開いておく
    TestBrowser owner = signedUp();
    TestBrowser joiner = signedUp();
    long workspace = createWorkspace(owner, "同時の参加");
    String token = token(owner, workspace);
    long me = userId(joiner);
    CountDownLatch inserted = new CountDownLatch(1);
    CountDownLatch release = new CountDownLatch(1);
    CompletableFuture<Void> other =
        CompletableFuture.runAsync(() ->
            db.transaction(configuration -> {
              DSLContext tx = configuration.dsl();
              tx.execute(
                  "INSERT INTO workspace_members (workspace_id, user_id) VALUES (?, ?)",
                  workspace,
                  me);
              tx.execute(
                  "INSERT INTO conversation_members"
                      + " (conversation_id, user_id, joined_seq, read_seq, max_read_seq)"
                      + " SELECT conversation_id, ?, 0, 0, 0 FROM channels"
                      + " WHERE workspace_id = ? AND is_general",
                  me,
                  workspace);
              inserted.countDown();
              release.await();
            }));
    assertThat(inserted.await(10, TimeUnit.SECONDS)).isTrue();

    CompletableFuture<Response> acceptance =
        CompletableFuture.supplyAsync(() -> accept(joiner, token));
    // 参加が、もう1つの参加の確定を待っている
    awaitLockWait("%workspace_members%");
    release.countDown();
    other.get(10, TimeUnit.SECONDS);

    Response response = acceptance.get(10, TimeUnit.SECONDS);
    assertThat(response.status()).isEqualTo(200);
    assertThat(response.json().get("role").asString()).isEqualTo("member");
    assertThat(memberRows(workspace, me)).isEqualTo(1);
    assertThat(generalRows(workspace, me)).isEqualTo(1);
  }

  @Test
  void AC_F11_3_無効にするのと同時に参加すると_無効が先に確定すれば参加できない() throws Exception {
    // 無効にする操作と同じく、リンクの行を消して、確定していない接続を開いておく
    TestBrowser owner = signedUp();
    TestBrowser joiner = signedUp();
    long workspace = createWorkspace(owner, "同時の無効");
    String token = token(owner, workspace);
    CountDownLatch deleted = new CountDownLatch(1);
    CountDownLatch release = new CountDownLatch(1);
    CompletableFuture<Void> revocation =
        CompletableFuture.runAsync(() ->
            db.transaction(configuration -> {
              DSLContext tx = configuration.dsl();
              tx.execute("DELETE FROM workspace_invites WHERE workspace_id = ?", workspace);
              deleted.countDown();
              release.await();
            }));
    assertThat(deleted.await(10, TimeUnit.SECONDS)).isTrue();

    CompletableFuture<Response> acceptance =
        CompletableFuture.supplyAsync(() -> accept(joiner, token));
    awaitLockWait("%workspace_invites%");
    release.countDown();
    revocation.get(10, TimeUnit.SECONDS);

    assertNotFound(acceptance.get(10, TimeUnit.SECONDS), "同時の無効");
    assertThat(memberRows(workspace, userId(joiner))).isZero();
  }

  @Test
  void 退会の途中に参加しようとすると_退会の確定を待ち_401で参加しない() throws Exception {
    // 退会と同じく、人の行を FOR UPDATE で押さえた接続を、別のスレッドで開いておく
    TestBrowser owner = signedUp();
    TestBrowser joiner = signedUp();
    long workspace = createWorkspace(owner, "退会の途中");
    String token = token(owner, workspace);
    long me = userId(joiner);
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

    CompletableFuture<Response> acceptance =
        CompletableFuture.supplyAsync(() -> accept(joiner, token));
    awaitLockWait("%users%");
    release.countDown();
    withdrawal.get(10, TimeUnit.SECONDS);

    assertThat(acceptance.get(10, TimeUnit.SECONDS).status()).isEqualTo(401);
    assertThat(memberRows(workspace, me)).isZero();
    assertThat(generalRows(workspace, me)).isZero();
  }

  @Test
  void AC_C_1_ログインしていなければ_参加も_オーナーの操作も401() {
    TestBrowser owner = signedUp();
    long workspace = createWorkspace(owner, "開発");
    String token = token(owner, workspace);
    TestBrowser browser = new TestBrowser(port);

    for (Response response :
        List.of(
            accept(browser, token),
            browser.get(invitePath(workspace)),
            issue(browser, workspace),
            browser.delete(invitePath(workspace)))) {
      assertThat(response.status()).isEqualTo(401);
      assertThat(response.json().get("code").asString()).isEqualTo("UNAUTHENTICATED");
    }
  }

  /** ほかの接続が、{@code pattern} に合う SQL で行のロックを待つまで待つ */
  private void awaitLockWait(String pattern) {
    await()
        .atMost(Duration.ofSeconds(10))
        .until(() ->
            count(
                    "SELECT count(*) FROM pg_stat_activity"
                        + " WHERE wait_event_type = 'Lock' AND query LIKE ?",
                    pattern)
                > 0);
  }
}
