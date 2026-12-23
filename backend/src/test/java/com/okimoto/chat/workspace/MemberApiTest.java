package com.okimoto.chat.workspace;

import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;

import com.okimoto.chat.support.TestBrowser;
import com.okimoto.chat.support.TestBrowser.FilePart;
import com.okimoto.chat.support.TestBrowser.Response;
import com.okimoto.chat.support.TestWorkspaces;
import com.okimoto.chat.support.TestcontainersConfiguration;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Arrays;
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

/** メンバー一覧とキック（docs/api.md 2.2、docs/features.md F-14・F-15） */
@Import(TestcontainersConfiguration.class)
@SpringBootTest(webEnvironment = WebEnvironment.RANDOM_PORT)
@ActiveProfiles("test")
class MemberApiTest {

  private static final AtomicLong NAMES = new AtomicLong();
  private static final byte[] PNG_HEAD = {
    (byte) 0x89, 'P', 'N', 'G', 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 0x0D, 'I', 'H', 'D', 'R'
  };

  @LocalServerPort private int port;
  @Autowired private DSLContext db;

  private TestBrowser signedUp() {
    TestBrowser browser = new TestBrowser(port);
    String username = "m" + Long.toString(System.nanoTime(), 36) + NAMES.incrementAndGet();
    assertThat(
            browser
                .post("/api/auth/signup", Map.of("username", username, "password", "correct horse"))
                .status())
        .isEqualTo(201);
    return browser;
  }

  private TestBrowser signedUp(String displayName) {
    TestBrowser browser = signedUp();
    assertThat(browser.patch("/api/me", Map.of("displayName", displayName)).status())
        .isEqualTo(200);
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

  private static String membersPath(long workspaceId) {
    return "/api/workspaces/" + workspaceId + "/members";
  }

  private static Response kick(TestBrowser browser, long workspaceId, long userId) {
    return browser.delete(membersPath(workspaceId) + "/" + userId);
  }

  private static String token(TestBrowser owner, long workspaceId) {
    Response response = owner.post("/api/workspaces/" + workspaceId + "/invite");
    assertThat(response.status()).isEqualTo(200);
    return response.json().get("token").asString();
  }

  private static List<JsonNode> members(TestBrowser browser, long workspaceId) {
    Response response = browser.get(membersPath(workspaceId));
    assertThat(response.status()).isEqualTo(200);
    List<JsonNode> members = new ArrayList<>();
    response.json().forEach(members::add);
    return members;
  }

  private static List<String> displayNames(TestBrowser browser, long workspaceId) {
    return members(browser, workspaceId).stream()
        .map(member -> member.get("displayName").asString())
        .toList();
  }

  private static List<Long> workspaceIds(TestBrowser browser) {
    List<Long> ids = new ArrayList<>();
    browser.get("/api/workspaces").json().forEach(w -> ids.add(w.get("id").asLong()));
    return ids;
  }

  private long memberRows(long workspaceId, long userId) {
    return count(
        "SELECT count(*) FROM workspace_members WHERE workspace_id = ? AND user_id = ?",
        workspaceId,
        userId);
  }

  /** ワークスペースのチャンネルの参加の行（今は #general だけ） */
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

  @Test
  void AC_F14_1_メンバーの全員について_ユーザーIDと表示名とステータスとアバターと役割が分かる() {
    TestBrowser owner = signedUp("オーナー");
    TestBrowser member = signedUp("メンバー");
    long workspace = createWorkspace(owner, "開発");
    TestWorkspaces.join(owner, workspace, member);
    assertThat(member.patch("/api/me", Map.of("statusText", "会議中")).status()).isEqualTo(200);
    byte[] png = Arrays.copyOf(PNG_HEAD, 100);
    Response uploaded =
        member.putFile("/api/me/avatar", "file", new FilePart("me.png", "image/png", png));
    assertThat(uploaded.status()).isEqualTo(200);

    JsonNode me = member.get("/api/me").json();
    JsonNode ownerMe = owner.get("/api/me").json();
    List<JsonNode> listed = members(owner, workspace);

    assertThat(listed).hasSize(2);
    JsonNode first = listed.get(0);
    assertThat(first.get("id").asLong()).isEqualTo(ownerMe.get("id").asLong());
    assertThat(first.get("username").asString()).isEqualTo(ownerMe.get("username").asString());
    assertThat(first.get("displayName").asString()).isEqualTo("オーナー");
    assertThat(first.get("statusText").asString()).isEmpty();
    assertThat(first.get("avatarUrl").isNull()).isTrue();
    assertThat(first.get("role").asString()).isEqualTo("owner");
    JsonNode second = listed.get(1);
    assertThat(second.get("id").asLong()).isEqualTo(me.get("id").asLong());
    assertThat(second.get("username").asString()).isEqualTo(me.get("username").asString());
    assertThat(second.get("displayName").asString()).isEqualTo("メンバー");
    assertThat(second.get("statusText").asString()).isEqualTo("会議中");
    assertThat(second.get("avatarUrl").asString()).isEqualTo(me.get("avatarUrl").asString());
    assertThat(second.get("role").asString()).isEqualTo("member");
    assertThat(second.properties()).hasSize(6);
  }

  @Test
  void AC_F12_1_参加した人は_ほかのメンバーの一覧にも出て_参加した人からも全員が見える() {
    TestBrowser owner = signedUp("オーナー");
    TestBrowser first = signedUp("先の人");
    TestBrowser late = signedUp("後の人");
    long workspace = createWorkspace(owner, "開発");
    TestWorkspaces.join(owner, workspace, first);
    TestWorkspaces.join(owner, workspace, late);

    assertThat(displayNames(first, workspace)).containsExactlyInAnyOrder("オーナー", "先の人", "後の人");
    assertThat(displayNames(late, workspace)).containsExactlyInAnyOrder("オーナー", "先の人", "後の人");
  }

  @Test
  void AC_F14_1_オーナーが先頭で_あとは表示名の辞書の順に並ぶ() {
    TestBrowser owner = signedUp("ゆ");
    long workspace = createWorkspace(owner, "並び");
    for (String name : List.of("べ", "Beta", "あ", "alpha")) {
      TestWorkspaces.join(owner, workspace, signedUp(name));
    }

    // 文字の番号の順（"Beta" < "alpha"）ではなく、大文字と小文字を区別しない辞書の順にする
    assertThat(displayNames(owner, workspace)).containsExactly("ゆ", "alpha", "Beta", "あ", "べ");
  }

  @Test
  void メンバーでない人と_ないワークスペースには_一覧は404() {
    TestBrowser owner = signedUp();
    TestBrowser stranger = signedUp();
    long workspace = createWorkspace(owner, "秘密の名前");

    Response response = stranger.get(membersPath(workspace));
    assertCode(response, 404, "NOT_FOUND");
    assertThat(response.body()).doesNotContain("秘密の名前");
    assertCode(owner.get(membersPath(Long.MAX_VALUE)), 404, "NOT_FOUND");
  }

  @Test
  void AC_F15_1_オーナーがキックすると_ワークスペースとチャンネルから外れ_一覧からも消える() {
    TestBrowser owner = signedUp("オーナー");
    TestBrowser kicked = signedUp("外される人");
    TestBrowser other = signedUp("残る人");
    long workspace = createWorkspace(owner, "開発");
    TestWorkspaces.join(owner, workspace, kicked);
    TestWorkspaces.join(owner, workspace, other);
    long kickedId = userId(kicked);

    assertThat(kick(owner, workspace, kickedId).status()).isEqualTo(204);

    assertThat(memberRows(workspace, kickedId)).isZero();
    assertThat(channelRows(workspace, kickedId)).isZero();
    assertThat(displayNames(other, workspace)).containsExactly("オーナー", "残る人");
    assertThat(channelRows(workspace, userId(other))).isEqualTo(1);
    assertThat(workspaceIds(kicked)).doesNotContain(workspace);
    assertCode(kicked.get(membersPath(workspace)), 404, "NOT_FOUND");
  }

  @Test
  void AC_F15_1_メンバーはキックできず_403で_相手は残る() {
    TestBrowser owner = signedUp();
    TestBrowser member = signedUp();
    TestBrowser target = signedUp();
    long workspace = createWorkspace(owner, "開発");
    TestWorkspaces.join(owner, workspace, member);
    TestWorkspaces.join(owner, workspace, target);
    String token = token(owner, workspace);

    assertCode(kick(member, workspace, userId(target)), 403, "FORBIDDEN");
    assertCode(kick(member, workspace, userId(owner)), 403, "FORBIDDEN");

    assertThat(memberRows(workspace, userId(target))).isEqualTo(1);
    assertThat(memberRows(workspace, userId(owner))).isEqualTo(1);
    assertThat(owner.get("/api/workspaces/" + workspace + "/invite").json().get("token").asString())
        .isEqualTo(token);
  }

  @Test
  void AC_F15_1_オーナーは自分をキックできず_403() {
    TestBrowser owner = signedUp();
    long workspace = createWorkspace(owner, "開発");
    long ownerId = userId(owner);

    assertCode(kick(owner, workspace, ownerId), 403, "FORBIDDEN");

    assertThat(memberRows(workspace, ownerId)).isEqualTo(1);
    assertThat(channelRows(workspace, ownerId)).isEqualTo(1);
  }

  @Test
  void メンバーでない人はキックできず_404で_メンバーでない相手のキックも404() {
    TestBrowser owner = signedUp();
    TestBrowser member = signedUp();
    TestBrowser stranger = signedUp();
    long workspace = createWorkspace(owner, "開発");
    TestWorkspaces.join(owner, workspace, member);
    String token = token(owner, workspace);

    assertCode(kick(stranger, workspace, userId(member)), 404, "NOT_FOUND");
    assertCode(kick(stranger, workspace, userId(stranger)), 404, "NOT_FOUND");
    assertCode(kick(owner, workspace, userId(stranger)), 404, "NOT_FOUND");
    assertCode(kick(owner, Long.MAX_VALUE, userId(member)), 404, "NOT_FOUND");

    assertThat(memberRows(workspace, userId(member))).isEqualTo(1);
    // 相手がメンバーでなければ、キックしていないので招待リンクもそのまま
    assertThat(owner.get("/api/workspaces/" + workspace + "/invite").json().get("token").asString())
        .isEqualTo(token);
  }

  @Test
  void AC_F15_3_キックされても_ほかのワークスペースはそのまま使える() {
    TestBrowser owner = signedUp();
    TestBrowser kicked = signedUp("外される人");
    long workspace = createWorkspace(owner, "開発");
    long other = createWorkspace(owner, "営業");
    long own = createWorkspace(kicked, "自分の");
    TestWorkspaces.join(owner, workspace, kicked);
    TestWorkspaces.join(owner, other, kicked);
    long kickedId = userId(kicked);

    assertThat(kick(owner, workspace, kickedId).status()).isEqualTo(204);

    assertThat(workspaceIds(kicked)).containsExactlyInAnyOrder(other, own);
    assertThat(displayNames(owner, other)).contains("外される人");
    assertThat(channelRows(other, kickedId)).isEqualTo(1);
    assertThat(channelRows(own, kickedId)).isEqualTo(1);
    assertThat(members(kicked, own)).hasSize(1);
  }

  @Test
  void AC_F15_4_キックの前に発行した招待リンクでは戻れず_新しいリンクなら参加できる() {
    TestBrowser owner = signedUp();
    TestBrowser kicked = signedUp();
    long workspace = createWorkspace(owner, "開発");
    String before = token(owner, workspace);
    assertThat(kicked.post("/api/invites/" + before + "/acceptance").status()).isEqualTo(200);
    long kickedId = userId(kicked);

    assertThat(kick(owner, workspace, kickedId).status()).isEqualTo(204);

    assertThat(owner.get("/api/workspaces/" + workspace + "/invite").status()).isEqualTo(204);
    assertCode(kicked.post("/api/invites/" + before + "/acceptance"), 404, "NOT_FOUND");
    assertThat(memberRows(workspace, kickedId)).isZero();

    String after = token(owner, workspace);
    Response rejoined = kicked.post("/api/invites/" + after + "/acceptance");
    assertThat(rejoined.status()).isEqualTo(200);
    assertThat(rejoined.json().get("role").asString()).isEqualTo("member");
    assertThat(memberRows(workspace, kickedId)).isEqualTo(1);
    assertThat(channelRows(workspace, kickedId)).isEqualTo(1);
  }

  @Test
  void AC_F15_4_キックされる人が前のリンクで承諾している途中なら_キックは確定を待ってから外す() throws Exception {
    // 承諾と同じく、リンクの行を FOR SHARE で押さえた接続を、別のスレッドで開いておく
    TestBrowser owner = signedUp();
    TestBrowser kicked = signedUp();
    long workspace = createWorkspace(owner, "同時のキック");
    String token = token(owner, workspace);
    assertThat(kicked.post("/api/invites/" + token + "/acceptance").status()).isEqualTo(200);
    long kickedId = userId(kicked);
    CountDownLatch locked = new CountDownLatch(1);
    CountDownLatch release = new CountDownLatch(1);
    CompletableFuture<Void> acceptance =
        CompletableFuture.runAsync(() ->
            db.transaction(configuration -> {
              DSLContext tx = configuration.dsl();
              tx.execute("SELECT 1 FROM workspace_invites WHERE token = ? FOR SHARE", token);
              locked.countDown();
              release.await();
              // 承諾の続き：参加済みなので、メンバーの行は何も変えない
              tx.execute(
                  "INSERT INTO workspace_members (workspace_id, user_id) VALUES (?, ?)"
                      + " ON CONFLICT DO NOTHING",
                  workspace,
                  kickedId);
            }));
    assertThat(locked.await(10, TimeUnit.SECONDS)).isTrue();

    CompletableFuture<Response> kicking =
        CompletableFuture.supplyAsync(() -> kick(owner, workspace, kickedId));
    awaitLockWait("%workspace_invites%");
    release.countDown();

    // 承諾は待たされずに確定し（キックが先にメンバーの行を消していると、ここで互いに待ち合う）、キックはそのあとで外す
    acceptance.get(10, TimeUnit.SECONDS);
    assertThat(kicking.get(10, TimeUnit.SECONDS).status()).isEqualTo(204);
    assertThat(memberRows(workspace, kickedId)).isZero();
    assertThat(channelRows(workspace, kickedId)).isZero();
  }

  @Test
  void AC_C_1_ログインしていなければ_一覧もキックも401() {
    TestBrowser owner = signedUp();
    long workspace = createWorkspace(owner, "開発");
    TestBrowser browser = new TestBrowser(port);

    assertCode(browser.get(membersPath(workspace)), 401, "UNAUTHENTICATED");
    assertCode(kick(browser, workspace, userId(owner)), 401, "UNAUTHENTICATED");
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
