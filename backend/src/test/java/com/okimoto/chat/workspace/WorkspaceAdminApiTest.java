package com.okimoto.chat.workspace;

import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;

import com.okimoto.chat.support.TestBrowser;
import com.okimoto.chat.support.TestBrowser.Response;
import com.okimoto.chat.support.TestWorkspaces;
import com.okimoto.chat.support.TestcontainersConfiguration;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicLong;
import java.util.function.Supplier;
import org.jooq.DSLContext;
import org.jspecify.annotations.Nullable;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.SpringBootTest.WebEnvironment;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.context.annotation.Import;
import org.springframework.test.context.ActiveProfiles;
import tools.jackson.databind.JsonNode;

/** ワークスペースの名前の変更・削除・譲渡・退出（docs/api.md 2.2、docs/features.md F-16） */
@Import(TestcontainersConfiguration.class)
@SpringBootTest(webEnvironment = WebEnvironment.RANDOM_PORT)
@ActiveProfiles("test")
class WorkspaceAdminApiTest {

  private static final AtomicLong NAMES = new AtomicLong();
  private static final String PASSWORD = "correct horse";

  @LocalServerPort private int port;
  @Autowired private DSLContext db;

  private TestBrowser signedUp() {
    TestBrowser browser = new TestBrowser(port);
    String username = "a" + Long.toString(System.nanoTime(), 36) + NAMES.incrementAndGet();
    assertThat(
            browser
                .post("/api/auth/signup", Map.of("username", username, "password", PASSWORD))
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

  private static String path(long workspaceId) {
    return "/api/workspaces/" + workspaceId;
  }

  private static Response rename(TestBrowser browser, long workspaceId, String name) {
    return browser.patch(path(workspaceId), Map.of("name", name));
  }

  private static Response delete(TestBrowser browser, long workspaceId, String name) {
    return browser.post(path(workspaceId) + "/deletion", Map.of("name", name));
  }

  private static Response transfer(TestBrowser browser, long workspaceId, long userId) {
    return browser.put(path(workspaceId) + "/owner", Map.of("userId", userId));
  }

  private static Response leave(TestBrowser browser, long workspaceId) {
    return browser.delete(path(workspaceId) + "/members/me");
  }

  /** {@code browser} の一覧での、そのワークスペースの1件。なければ null */
  private static @Nullable JsonNode listed(TestBrowser browser, long workspaceId) {
    for (JsonNode workspace : browser.get("/api/workspaces").json()) {
      if (workspace.get("id").asLong() == workspaceId) {
        return workspace;
      }
    }
    return null;
  }

  private static String role(TestBrowser browser, long workspaceId) {
    return listed(browser, workspaceId).get("role").asString();
  }

  private long ownerId(long workspaceId) {
    return count("SELECT owner_id FROM workspaces WHERE id = ?", workspaceId);
  }

  private long memberRows(long workspaceId, long userId) {
    return count(
        "SELECT count(*) FROM workspace_members WHERE workspace_id = ? AND user_id = ?",
        workspaceId,
        userId);
  }

  private long channelRows(long workspaceId, long userId) {
    return count(
        "SELECT count(*) FROM conversation_members cm"
            + " JOIN channels ch ON ch.conversation_id = cm.conversation_id"
            + " WHERE ch.workspace_id = ? AND cm.user_id = ?",
        workspaceId,
        userId);
  }

  private static void assertCode(Response response, int status, String code) {
    assertThat(response.status()).isEqualTo(status);
    assertThat(response.json().get("code").asString()).isEqualTo(code);
  }

  private static void assertFieldError(Response response, String field, String code) {
    assertCode(response, 400, "VALIDATION_ERROR");
    List<String> errors = new ArrayList<>();
    response
        .json()
        .get("errors")
        .forEach(e -> errors.add(e.get("field").asString() + ":" + e.get("code").asString()));
    assertThat(errors).containsExactly(field + ":" + code);
  }

  // 名前の変更

  @Test
  void AC_F16_1_オーナーが名前を変えると_前後の空白を除いて保存し_ほかのメンバーの一覧にも出る() {
    TestBrowser owner = signedUp();
    TestBrowser member = signedUp();
    long workspace = createWorkspace(owner, "開発");
    TestWorkspaces.join(owner, workspace, member);

    Response response = rename(owner, workspace, "　新しい名前 ");

    assertThat(response.status()).isEqualTo(200);
    assertThat(response.json().get("id").asLong()).isEqualTo(workspace);
    assertThat(response.json().get("name").asString()).isEqualTo("新しい名前");
    assertThat(response.json().get("role").asString()).isEqualTo("owner");
    assertThat(response.json().get("generalChannelId").asLong())
        .isEqualTo(listed(owner, workspace).get("generalChannelId").asLong());
    assertThat(listed(member, workspace).get("name").asString()).isEqualTo("新しい名前");
  }

  @Test
  void 名前が決まりの外なら_400で_名前は変わらない() {
    TestBrowser owner = signedUp();
    long workspace = createWorkspace(owner, "開発");

    assertFieldError(rename(owner, workspace, "  "), "name", "REQUIRED");
    assertFieldError(rename(owner, workspace, "あ".repeat(51)), "name", "TOO_LONG");
    assertFieldError(owner.patch(path(workspace), Map.of()), "name", "REQUIRED");
    assertThat(listed(owner, workspace).get("name").asString()).isEqualTo("開発");
  }

  @Test
  void AC_F16_6_メンバーは名前を変えられず403で_メンバーでない人には404() {
    TestBrowser owner = signedUp();
    TestBrowser member = signedUp();
    TestBrowser stranger = signedUp();
    long workspace = createWorkspace(owner, "開発");
    TestWorkspaces.join(owner, workspace, member);

    assertCode(rename(member, workspace, "乗っ取り"), 403, "FORBIDDEN");
    assertCode(rename(stranger, workspace, "乗っ取り"), 404, "NOT_FOUND");
    assertCode(rename(owner, Long.MAX_VALUE, "乗っ取り"), 404, "NOT_FOUND");
    assertThat(listed(owner, workspace).get("name").asString()).isEqualTo("開発");
  }

  // 削除

  @Test
  void AC_F16_2_名前を正しく入れると削除でき_チャンネル_招待リンク_メンバーも消え_だれにも見えない() {
    TestBrowser owner = signedUp();
    TestBrowser member = signedUp();
    long workspace = createWorkspace(owner, "消す");
    long other = createWorkspace(owner, "残す");
    TestWorkspaces.join(owner, workspace, member);

    // 前後の空白は除いて比べる（保存した名前にも空白はない）
    assertThat(delete(owner, workspace, " 消す　").status()).isEqualTo(204);

    assertThat(count("SELECT count(*) FROM workspaces WHERE id = ?", workspace)).isZero();
    assertThat(count("SELECT count(*) FROM workspace_members WHERE workspace_id = ?", workspace))
        .isZero();
    assertThat(count("SELECT count(*) FROM conversations WHERE workspace_id = ?", workspace))
        .isZero();
    assertThat(count("SELECT count(*) FROM workspace_invites WHERE workspace_id = ?", workspace))
        .isZero();
    assertThat(listed(owner, workspace)).isNull();
    assertThat(listed(member, workspace)).isNull();
    assertThat(listed(owner, other)).isNotNull();
    assertCode(member.get(path(workspace) + "/members"), 404, "NOT_FOUND");
  }

  @Test
  void AC_F16_2_名前が合わなければ_400で何も消さない() {
    TestBrowser owner = signedUp();
    long workspace = createWorkspace(owner, "開発");

    assertFieldError(delete(owner, workspace, "開発する"), "name", "MISMATCH");
    assertFieldError(delete(owner, workspace, " "), "name", "REQUIRED");
    assertFieldError(owner.post(path(workspace) + "/deletion", Map.of()), "name", "REQUIRED");
    assertThat(listed(owner, workspace)).isNotNull();
  }

  @Test
  void AC_F16_6_メンバーは削除できず403で_メンバーでない人には404() {
    TestBrowser owner = signedUp();
    TestBrowser member = signedUp();
    TestBrowser stranger = signedUp();
    long workspace = createWorkspace(owner, "開発");
    TestWorkspaces.join(owner, workspace, member);

    assertCode(delete(member, workspace, "開発"), 403, "FORBIDDEN");
    Response response = delete(stranger, workspace, "開発");
    assertCode(response, 404, "NOT_FOUND");
    assertCode(delete(owner, Long.MAX_VALUE, "開発"), 404, "NOT_FOUND");
    assertThat(listed(owner, workspace)).isNotNull();
  }

  // 譲渡

  @Test
  void AC_F16_3_譲渡すると役割が入れ替わり_オーナーの操作も入れ替わる() {
    TestBrowser owner = signedUp();
    TestBrowser member = signedUp();
    long workspace = createWorkspace(owner, "開発");
    TestWorkspaces.join(owner, workspace, member);
    long memberId = userId(member);

    assertThat(transfer(owner, workspace, memberId).status()).isEqualTo(204);

    assertThat(ownerId(workspace)).isEqualTo(memberId);
    assertThat(role(owner, workspace)).isEqualTo("member");
    assertThat(role(member, workspace)).isEqualTo("owner");
    assertThat(member.get(path(workspace) + "/members").json().get(0).get("id").asLong())
        .isEqualTo(memberId);
    assertCode(owner.post(path(workspace) + "/invite"), 403, "FORBIDDEN");
    assertThat(member.post(path(workspace) + "/invite").status()).isEqualTo(200);
    // 元のオーナーは、メンバーになったので退出できる
    assertThat(leave(owner, workspace).status()).isEqualTo(204);
  }

  @Test
  void 譲渡の相手がメンバーでなければ404で_相手がなければ400で_自分を選ぶと何も変えない() {
    TestBrowser owner = signedUp();
    TestBrowser stranger = signedUp();
    long workspace = createWorkspace(owner, "開発");
    long ownerId = userId(owner);

    assertCode(transfer(owner, workspace, userId(stranger)), 404, "NOT_FOUND");
    assertCode(transfer(owner, workspace, Long.MAX_VALUE), 404, "NOT_FOUND");
    assertFieldError(owner.put(path(workspace) + "/owner", Map.of()), "userId", "REQUIRED");
    assertThat(transfer(owner, workspace, ownerId).status()).isEqualTo(204);

    assertThat(ownerId(workspace)).isEqualTo(ownerId);
  }

  @Test
  void AC_F16_6_メンバーは譲渡できず403で_メンバーでない人には404() {
    TestBrowser owner = signedUp();
    TestBrowser member = signedUp();
    TestBrowser stranger = signedUp();
    long workspace = createWorkspace(owner, "開発");
    TestWorkspaces.join(owner, workspace, member);
    long ownerId = userId(owner);

    assertCode(transfer(member, workspace, userId(member)), 403, "FORBIDDEN");
    assertCode(transfer(stranger, workspace, userId(stranger)), 404, "NOT_FOUND");
    assertCode(transfer(owner, Long.MAX_VALUE, userId(member)), 404, "NOT_FOUND");
    assertThat(ownerId(workspace)).isEqualTo(ownerId);
  }

  // 退出

  @Test
  void AC_F16_4_メンバーは退出でき_チャンネルからも抜け_そのあとは見られない() {
    TestBrowser owner = signedUp();
    TestBrowser member = signedUp();
    long workspace = createWorkspace(owner, "開発");
    long other = createWorkspace(owner, "営業");
    TestWorkspaces.join(owner, workspace, member);
    TestWorkspaces.join(owner, other, member);
    long memberId = userId(member);

    assertThat(leave(member, workspace).status()).isEqualTo(204);

    assertThat(memberRows(workspace, memberId)).isZero();
    assertThat(channelRows(workspace, memberId)).isZero();
    assertThat(listed(member, workspace)).isNull();
    assertCode(member.get(path(workspace) + "/members"), 404, "NOT_FOUND");
    assertThat(owner.get(path(workspace) + "/members").json()).hasSize(1);
    // ほかのワークスペースはそのまま
    assertThat(memberRows(other, memberId)).isEqualTo(1);
    assertThat(channelRows(other, memberId)).isEqualTo(1);
  }

  @Test
  void AC_F16_4_オーナーは退出できず_409で譲渡か削除を案内する() {
    TestBrowser owner = signedUp();
    long workspace = createWorkspace(owner, "開発");
    long ownerId = userId(owner);

    assertCode(leave(owner, workspace), 409, "OWNER_MUST_TRANSFER");

    assertThat(memberRows(workspace, ownerId)).isEqualTo(1);
    assertThat(channelRows(workspace, ownerId)).isEqualTo(1);
  }

  @Test
  void メンバーでない人の退出は404() {
    TestBrowser owner = signedUp();
    TestBrowser stranger = signedUp();
    long workspace = createWorkspace(owner, "開発");

    assertCode(leave(stranger, workspace), 404, "NOT_FOUND");
    assertCode(leave(owner, Long.MAX_VALUE), 404, "NOT_FOUND");
  }

  @Test
  void AC_C_1_ログインしていなければ_どの操作も401() {
    TestBrowser owner = signedUp();
    long workspace = createWorkspace(owner, "開発");
    TestBrowser browser = new TestBrowser(port);

    for (Response response :
        List.of(
            rename(browser, workspace, "新しい名前"),
            delete(browser, workspace, "開発"),
            transfer(browser, workspace, userId(owner)),
            leave(browser, workspace))) {
      assertCode(response, 401, "UNAUTHENTICATED");
    }
  }

  // 同時の操作（AC-F16-5）

  /** 譲渡と同じく、{@code owner_id} を変えて、確定していない接続を開いておく。{@code operation} がロックを待ってから確定する */
  private <T> T whileTransferring(long workspaceId, long newOwnerId, Supplier<T> operation)
      throws Exception {
    CountDownLatch updated = new CountDownLatch(1);
    CountDownLatch release = new CountDownLatch(1);
    CompletableFuture<Void> transferring =
        CompletableFuture.runAsync(() ->
            db.transaction(configuration -> {
              DSLContext tx = configuration.dsl();
              tx.execute(
                  "UPDATE workspaces SET owner_id = ? WHERE id = ?", newOwnerId, workspaceId);
              updated.countDown();
              release.await();
            }));
    assertThat(updated.await(10, TimeUnit.SECONDS)).isTrue();
    CompletableFuture<T> result = CompletableFuture.supplyAsync(operation);
    awaitLockWait("%workspaces%");
    release.countDown();
    transferring.get(10, TimeUnit.SECONDS);
    return result.get(10, TimeUnit.SECONDS);
  }

  @Test
  void AC_F16_5_譲渡の途中に相手が退会すると_譲渡の確定を待ち_オーナーになったので409で退会しない() throws Exception {
    TestBrowser owner = signedUp();
    TestBrowser member = signedUp();
    long workspace = createWorkspace(owner, "同時の退会");
    TestWorkspaces.join(owner, workspace, member);
    long memberId = userId(member);

    Response response =
        whileTransferring(
            workspace,
            memberId,
            () -> member.post("/api/me/withdrawal", Map.of("password", PASSWORD)));

    assertCode(response, 409, "OWNER_MUST_TRANSFER");
    assertThat(ownerId(workspace)).isEqualTo(memberId);
    assertThat(memberRows(workspace, memberId)).isEqualTo(1);
    assertThat(count("SELECT count(*) FROM users WHERE id = ? AND deleted_at IS NULL", memberId))
        .isEqualTo(1);
  }

  @Test
  void AC_F16_5_譲渡の途中に相手が退出すると_譲渡の確定を待ち_409で退出しない() throws Exception {
    TestBrowser owner = signedUp();
    TestBrowser member = signedUp();
    long workspace = createWorkspace(owner, "同時の退出");
    TestWorkspaces.join(owner, workspace, member);
    long memberId = userId(member);

    Response response = whileTransferring(workspace, memberId, () -> leave(member, workspace));

    assertCode(response, 409, "OWNER_MUST_TRANSFER");
    assertThat(ownerId(workspace)).isEqualTo(memberId);
    assertThat(memberRows(workspace, memberId)).isEqualTo(1);
  }

  @Test
  void AC_F16_5_譲渡の途中に元のオーナーが相手をキックすると_譲渡の確定を待ち_403でキックしない() throws Exception {
    TestBrowser owner = signedUp();
    TestBrowser member = signedUp();
    long workspace = createWorkspace(owner, "同時のキック");
    TestWorkspaces.join(owner, workspace, member);
    long memberId = userId(member);

    Response response =
        whileTransferring(
            workspace, memberId, () -> owner.delete(path(workspace) + "/members/" + memberId));

    assertCode(response, 403, "FORBIDDEN");
    assertThat(ownerId(workspace)).isEqualTo(memberId);
    assertThat(memberRows(workspace, memberId)).isEqualTo(1);
  }

  @Test
  void 譲渡の途中に元のオーナーが招待リンクを発行し直すと_譲渡の確定を待ち_403で発行しない() throws Exception {
    TestBrowser owner = signedUp();
    TestBrowser member = signedUp();
    long workspace = createWorkspace(owner, "同時の発行");
    TestWorkspaces.join(owner, workspace, member);
    long memberId = userId(member);
    long invitesBefore =
        count("SELECT count(*) FROM workspace_invites WHERE workspace_id = ?", workspace);

    Response response =
        whileTransferring(workspace, memberId, () -> owner.post(path(workspace) + "/invite"));

    assertCode(response, 403, "FORBIDDEN");
    assertThat(count("SELECT count(*) FROM workspace_invites WHERE workspace_id = ?", workspace))
        .isEqualTo(invitesBefore);
  }

  @Test
  void AC_F16_5_相手が退会している途中に譲渡すると_退会の確定を待ち_相手がいないので404() throws Exception {
    // 退会と同じく、相手のメンバーの行を消して、確定していない接続を開いておく
    TestBrowser owner = signedUp();
    TestBrowser member = signedUp();
    long workspace = createWorkspace(owner, "退会の途中");
    TestWorkspaces.join(owner, workspace, member);
    long memberId = userId(member);
    long ownerId = userId(owner);
    CountDownLatch deleted = new CountDownLatch(1);
    CountDownLatch release = new CountDownLatch(1);
    CompletableFuture<Void> withdrawal =
        CompletableFuture.runAsync(() ->
            db.transaction(configuration -> {
              DSLContext tx = configuration.dsl();
              tx.execute("SELECT 1 FROM users WHERE id = ? FOR UPDATE", memberId);
              tx.execute("DELETE FROM workspace_members WHERE user_id = ?", memberId);
              tx.execute(
                  "UPDATE users SET deleted_at = now(), password_hash = null WHERE id = ?",
                  memberId);
              deleted.countDown();
              release.await();
            }));
    assertThat(deleted.await(10, TimeUnit.SECONDS)).isTrue();

    CompletableFuture<Response> transferring =
        CompletableFuture.supplyAsync(() -> transfer(owner, workspace, memberId));
    awaitLockWait("%workspace_members%");
    release.countDown();
    withdrawal.get(10, TimeUnit.SECONDS);

    assertCode(transferring.get(10, TimeUnit.SECONDS), 404, "NOT_FOUND");
    assertThat(ownerId(workspace)).isEqualTo(ownerId);
  }

  /** 削除と同じく、ワークスペースの行を {@code FOR UPDATE} でロックした接続を開いておく。{@code operation} がロックを待ってから、行を消して確定する */
  private <T> T whileDeleting(long workspaceId, Supplier<T> operation) throws Exception {
    CountDownLatch locked = new CountDownLatch(1);
    CountDownLatch release = new CountDownLatch(1);
    CompletableFuture<Void> deleting =
        CompletableFuture.runAsync(() ->
            db.transaction(configuration -> {
              DSLContext tx = configuration.dsl();
              tx.execute("SELECT 1 FROM workspaces WHERE id = ? FOR UPDATE", workspaceId);
              locked.countDown();
              release.await();
              tx.execute("DELETE FROM workspaces WHERE id = ?", workspaceId);
            }));
    assertThat(locked.await(10, TimeUnit.SECONDS)).isTrue();
    CompletableFuture<T> result = CompletableFuture.supplyAsync(operation);
    awaitLockWait("%workspaces%");
    release.countDown();
    // 削除は待たされずに確定する（相手がリンクの行を先に押さえていると、ここで互いに待ち合う）
    deleting.get(10, TimeUnit.SECONDS);
    return result.get(10, TimeUnit.SECONDS);
  }

  @Test
  void AC_F16_2_削除の途中に招待で参加しようとすると_削除の確定を待ち_404で参加しない() throws Exception {
    TestBrowser owner = signedUp();
    TestBrowser joiner = signedUp();
    long workspace = createWorkspace(owner, "削除の途中の参加");
    String token = owner.post(path(workspace) + "/invite").json().get("token").asString();

    Response response =
        whileDeleting(workspace, () -> joiner.post("/api/invites/" + token + "/acceptance"));

    assertCode(response, 404, "NOT_FOUND");
    assertThat(count("SELECT count(*) FROM workspace_members WHERE workspace_id = ?", workspace))
        .isZero();
  }

  @Test
  void AC_F16_2_削除の途中に退出しようとすると_削除の確定を待ち_もうないので404() throws Exception {
    TestBrowser owner = signedUp();
    TestBrowser member = signedUp();
    long workspace = createWorkspace(owner, "削除の途中の退出");
    TestWorkspaces.join(owner, workspace, member);

    assertCode(whileDeleting(workspace, () -> leave(member, workspace)), 404, "NOT_FOUND");
    assertCode(rename(owner, workspace, "新しい名前"), 404, "NOT_FOUND");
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
