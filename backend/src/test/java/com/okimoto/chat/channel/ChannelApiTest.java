package com.okimoto.chat.channel;

import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;

import com.okimoto.chat.support.TestBrowser;
import com.okimoto.chat.support.TestBrowser.Response;
import com.okimoto.chat.support.TestWorkspaces;
import com.okimoto.chat.support.TestcontainersConfiguration;
import java.time.Duration;
import java.util.ArrayList;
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

/** チャンネルの作成・一覧・参加・退出とサイドバー（docs/api.md 2.2・2.3・3.2、docs/features.md F-20・F-22・F-26） */
@Import(TestcontainersConfiguration.class)
@SpringBootTest(webEnvironment = WebEnvironment.RANDOM_PORT)
@ActiveProfiles("test")
class ChannelApiTest {

  private static final AtomicLong NAMES = new AtomicLong();
  private static final String PASSWORD = "correct horse";

  @LocalServerPort private int port;
  @Autowired private DSLContext db;

  private TestBrowser signedUp() {
    TestBrowser browser = new TestBrowser(port);
    String username = "c" + Long.toString(System.nanoTime(), 36) + NAMES.incrementAndGet();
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

  /** 作ったワークスペースの ID と #general の会話の ID */
  private record Workspace(long id, long general) {}

  private static Workspace createWorkspace(TestBrowser owner, String name) {
    Response response = owner.post("/api/workspaces", Map.of("name", name));
    assertThat(response.status()).isEqualTo(201);
    return new Workspace(
        response.json().get("id").asLong(), response.json().get("generalChannelId").asLong());
  }

  private static String channelsPath(Workspace workspace) {
    return "/api/workspaces/" + workspace.id() + "/channels";
  }

  private static Response create(
      TestBrowser browser, Workspace workspace, String name, boolean isPrivate) {
    return browser.post(
        channelsPath(workspace), Map.of("name", name, "description", "", "isPrivate", isPrivate));
  }

  private static long createChannel(
      TestBrowser owner, Workspace workspace, String name, boolean isPrivate) {
    Response response = create(owner, workspace, name, isPrivate);
    assertThat(response.status()).isEqualTo(201);
    return response.json().get("conversationId").asLong();
  }

  private static Response join(TestBrowser browser, long channel) {
    return browser.post("/api/channels/" + channel + "/join");
  }

  private static Response leave(TestBrowser browser, long channel) {
    return browser.delete("/api/channels/" + channel + "/members/me");
  }

  private static List<JsonNode> list(TestBrowser browser, Workspace workspace) {
    Response response = browser.get(channelsPath(workspace));
    assertThat(response.status()).isEqualTo(200);
    List<JsonNode> channels = new ArrayList<>();
    response.json().forEach(channels::add);
    return channels;
  }

  private static List<String> names(TestBrowser browser, Workspace workspace) {
    return list(browser, workspace).stream().map(c -> c.get("name").asString()).toList();
  }

  private static List<String> sidebarNames(TestBrowser browser, Workspace workspace) {
    Response response = browser.get("/api/workspaces/" + workspace.id() + "/sidebar");
    assertThat(response.status()).isEqualTo(200);
    List<String> names = new ArrayList<>();
    response.json().get("channels").forEach(c -> names.add(c.get("name").asString()));
    return names;
  }

  private long conversations(long conversationId) {
    return count("SELECT count(*) FROM conversations WHERE id = ?", conversationId);
  }

  private long participantRows(long conversationId, long userId) {
    return count(
        "SELECT count(*) FROM conversation_members WHERE conversation_id = ? AND user_id = ?",
        conversationId,
        userId);
  }

  private static void assertCode(Response response, int status, String code) {
    assertThat(response.status()).isEqualTo(status);
    assertThat(response.json().get("code").asString()).isEqualTo(code);
  }

  @Test
  void AC_F20_1_パブリックで作ると_作った人が参加し_全員の一覧に出る() {
    TestBrowser owner = signedUp();
    TestBrowser member = signedUp();
    Workspace workspace = createWorkspace(owner, "開発");
    TestWorkspaces.join(owner, workspace.id(), member);

    Response created =
        owner.post(
            channelsPath(workspace),
            Map.of("name", " Dev ", "description", " 開発の相談 ", "isPrivate", false));

    assertThat(created.status()).isEqualTo(201);
    long channel = created.json().get("conversationId").asLong();
    assertThat(created.json().toString())
        .isEqualTo(
            "{\"conversationId\":"
                + channel
                + ",\"name\":\"dev\",\"description\":\"開発の相談\",\"isPrivate\":false"
                + ",\"isGeneral\":false,\"memberCount\":1,\"joined\":true}");
    assertThat(names(member, workspace)).containsExactly("general", "dev");
    JsonNode seen = list(member, workspace).get(1);
    assertThat(seen.get("joined").asBoolean()).isFalse();
    assertThat(seen.get("memberCount").asLong()).isEqualTo(1);
    assertThat(participantRows(channel, userId(owner))).isEqualTo(1);
  }

  @Test
  void AC_F20_1_プライベートで作ると_参加者のほかには一覧に出ず_参加もできない() {
    TestBrowser owner = signedUp();
    TestBrowser member = signedUp();
    Workspace workspace = createWorkspace(owner, "開発");
    TestWorkspaces.join(owner, workspace.id(), member);

    long secret = createChannel(owner, workspace, "secret", true);

    assertThat(names(owner, workspace)).containsExactly("general", "secret");
    assertThat(list(owner, workspace).get(1).get("isPrivate").asBoolean()).isTrue();
    assertThat(names(member, workspace)).containsExactly("general");
    assertCode(join(member, secret), 404, "NOT_FOUND");
    assertThat(participantRows(secret, userId(member))).isZero();
    // 参加しているプライベートなら、何もせずに 204
    assertThat(join(owner, secret).status()).isEqualTo(204);
    assertThat(participantRows(secret, userId(owner))).isEqualTo(1);
  }

  @Test
  void AC_F20_1_公開の範囲を送らなければパブリックで_説明は空() {
    TestBrowser owner = signedUp();
    Workspace workspace = createWorkspace(owner, "開発");

    Response created = owner.post(channelsPath(workspace), Map.of("name", "random"));

    assertThat(created.status()).isEqualTo(201);
    assertThat(created.json().get("isPrivate").asBoolean()).isFalse();
    assertThat(created.json().get("description").asString()).isEmpty();
  }

  @Test
  void AC_F20_2_決まりの外の名前と説明は_項目ごとの理由で400にし_作らない() {
    TestBrowser owner = signedUp();
    Workspace workspace = createWorkspace(owner, "開発");

    Response response =
        owner.post(
            channelsPath(workspace),
            Map.of("name", "a b", "description", "あ".repeat(251), "isPrivate", false));

    assertCode(response, 400, "VALIDATION_ERROR");
    assertThat(response.json().get("errors").toString())
        .isEqualTo(
            "[{\"field\":\"name\",\"code\":\"INVALID_FORMAT\"},"
                + "{\"field\":\"description\",\"code\":\"TOO_LONG\"}]");
    assertThat(names(owner, workspace)).containsExactly("general");
  }

  @Test
  void AC_F20_3_大文字と小文字の違いだけの名前と_generalでは作れない() {
    TestBrowser owner = signedUp();
    Workspace workspace = createWorkspace(owner, "開発");
    Workspace other = createWorkspace(owner, "ほか");
    createChannel(owner, workspace, "dev", false);

    assertCode(create(owner, workspace, "DEV", true), 409, "CHANNEL_NAME_TAKEN");
    assertCode(create(owner, workspace, "General", false), 409, "CHANNEL_NAME_TAKEN");
    // ほかのワークスペースでは、同じ名前を使える
    assertThat(create(owner, other, "dev", false).status()).isEqualTo(201);
  }

  @Test
  void AC_F20_3_同じ名前で同時に作っても1件だけになる() throws Exception {
    TestBrowser owner = signedUp();
    Workspace workspace = createWorkspace(owner, "開発");
    TestBrowser second = owner.copy();

    CompletableFuture<Response> first =
        CompletableFuture.supplyAsync(() -> create(owner, workspace, "same", false));
    CompletableFuture<Response> other =
        CompletableFuture.supplyAsync(() -> create(second, workspace, "same", false));

    List<Integer> statuses =
        List.of(first.get(10, TimeUnit.SECONDS).status(), other.get(10, TimeUnit.SECONDS).status());
    assertThat(statuses).containsExactlyInAnyOrder(201, 409);
    assertThat(names(owner, workspace)).containsExactly("general", "same");
  }

  @Test
  void AC_F20_4_メンバーは作れず403_メンバーでなければ404() {
    TestBrowser owner = signedUp();
    TestBrowser member = signedUp();
    TestBrowser stranger = signedUp();
    Workspace workspace = createWorkspace(owner, "開発");
    TestWorkspaces.join(owner, workspace.id(), member);

    assertCode(create(member, workspace, "dev", false), 403, "FORBIDDEN");
    assertCode(create(stranger, workspace, "dev", false), 404, "NOT_FOUND");
    assertCode(stranger.get(channelsPath(workspace)), 404, "NOT_FOUND");
    assertThat(names(owner, workspace)).containsExactly("general");
  }

  @Test
  void AC_F22_1_一覧は_generalが先頭で_あとは名前の順に_説明と参加者の数と参加しているかが分かる() {
    TestBrowser owner = signedUp();
    TestBrowser member = signedUp();
    Workspace workspace = createWorkspace(owner, "開発");
    TestWorkspaces.join(owner, workspace.id(), member);
    owner.post(
        channelsPath(workspace), Map.of("name", "企画", "description", "企画の相談", "isPrivate", false));
    long alpha = createChannel(owner, workspace, "alpha", false);
    createChannel(owner, workspace, "hidden", true);
    assertThat(join(member, alpha).status()).isEqualTo(204);

    List<JsonNode> channels = list(member, workspace);

    assertThat(channels.stream().map(c -> c.get("name").asString()))
        .containsExactly("general", "alpha", "企画");
    assertThat(channels.get(0).get("isGeneral").asBoolean()).isTrue();
    assertThat(channels.get(0).get("memberCount").asLong()).isEqualTo(2);
    assertThat(channels.get(1).get("memberCount").asLong()).isEqualTo(2);
    assertThat(channels.get(1).get("joined").asBoolean()).isTrue();
    assertThat(channels.get(2).get("description").asString()).isEqualTo("企画の相談");
    assertThat(channels.get(2).get("joined").asBoolean()).isFalse();
  }

  @Test
  void AC_F22_2_パブリックに参加すると_既読の位置は今の変更番号になり_二度参加しても1件() {
    TestBrowser owner = signedUp();
    TestBrowser member = signedUp();
    Workspace workspace = createWorkspace(owner, "開発");
    TestWorkspaces.join(owner, workspace.id(), member);
    long channel = createChannel(owner, workspace, "dev", false);
    // 投稿は段階2 で作るので、変更番号を直に進めておく
    db.execute("UPDATE conversations SET last_seq = 5 WHERE id = ?", channel);

    assertThat(join(member, channel).status()).isEqualTo(204);
    assertThat(join(member, channel).status()).isEqualTo(204);

    long memberId = userId(member);
    assertThat(participantRows(channel, memberId)).isEqualTo(1);
    assertThat(
            count(
                "SELECT count(*) FROM conversation_members WHERE conversation_id = ? AND user_id = ?"
                    + " AND joined_seq = 5 AND read_seq = 5 AND max_read_seq = 5",
                channel,
                memberId))
        .isEqualTo(1);
    assertThat(sidebarNames(member, workspace)).containsExactly("general", "dev");
  }

  @Test
  void AC_C_4_メンバーでないワークスペースのチャンネルには_参加も退出もできず404() {
    TestBrowser owner = signedUp();
    TestBrowser stranger = signedUp();
    Workspace workspace = createWorkspace(owner, "開発");
    long channel = createChannel(owner, workspace, "dev", false);

    assertCode(join(stranger, channel), 404, "NOT_FOUND");
    assertCode(join(stranger, workspace.general()), 404, "NOT_FOUND");
    assertCode(leave(stranger, channel), 404, "NOT_FOUND");
    assertCode(join(owner, Long.MAX_VALUE), 404, "NOT_FOUND");
    assertThat(participantRows(channel, userId(stranger))).isZero();
  }

  @Test
  void AC_F22_3_退出するとサイドバーから消え_パブリックならまた参加できる() {
    TestBrowser owner = signedUp();
    TestBrowser member = signedUp();
    Workspace workspace = createWorkspace(owner, "開発");
    TestWorkspaces.join(owner, workspace.id(), member);
    long channel = createChannel(owner, workspace, "dev", false);
    assertThat(join(member, channel).status()).isEqualTo(204);

    assertThat(leave(member, channel).status()).isEqualTo(204);

    assertThat(sidebarNames(member, workspace)).containsExactly("general");
    assertThat(list(member, workspace).get(1).get("joined").asBoolean()).isFalse();
    // パブリックは、参加者が0人になっても残る
    assertThat(leave(owner, channel).status()).isEqualTo(204);
    assertThat(conversations(channel)).isEqualTo(1);
    assertThat(join(member, channel).status()).isEqualTo(204);
    assertThat(sidebarNames(member, workspace)).containsExactly("general", "dev");
  }

  @Test
  void AC_F22_3_参加していないチャンネルからは退出できず404() {
    TestBrowser owner = signedUp();
    TestBrowser member = signedUp();
    Workspace workspace = createWorkspace(owner, "開発");
    TestWorkspaces.join(owner, workspace.id(), member);
    long channel = createChannel(owner, workspace, "dev", false);

    assertCode(leave(member, channel), 404, "NOT_FOUND");
  }

  @Test
  void AC_F26_2_generalからは退出できず409() {
    TestBrowser owner = signedUp();
    Workspace workspace = createWorkspace(owner, "開発");

    assertCode(leave(owner, workspace.general()), 409, "GENERAL_CHANNEL");
    assertThat(participantRows(workspace.general(), userId(owner))).isEqualTo(1);
  }

  @Test
  void AC_F22_4_プライベートの最後の1人が退出すると_チャンネルが消え_名前をまた使える() {
    TestBrowser owner = signedUp();
    Workspace workspace = createWorkspace(owner, "開発");
    long secret = createChannel(owner, workspace, "secret", true);

    assertThat(leave(owner, secret).status()).isEqualTo(204);

    assertThat(conversations(secret)).isZero();
    assertThat(names(owner, workspace)).containsExactly("general");
    assertThat(create(owner, workspace, "secret", true).status()).isEqualTo(201);
  }

  @Test
  void AC_F22_4_キックで0人になったプライベートは消え_ほかの人が残るものとパブリックは残る() {
    TestBrowser owner = signedUp();
    TestBrowser member = signedUp();
    Workspace workspace = createWorkspace(owner, "開発");
    TestWorkspaces.join(owner, workspace.id(), member);
    long alone = createChannel(owner, workspace, "alone", true);
    long shared = createChannel(owner, workspace, "shared", true);
    long open = createChannel(owner, workspace, "open", false);
    long memberId = userId(member);
    // プライベートへの招待は14本目で作るので、参加の行を直に入れ、オーナーを外す
    for (long channel : new long[] {alone, shared}) {
      db.execute(
          "INSERT INTO conversation_members (conversation_id, user_id, joined_seq, read_seq,"
              + " max_read_seq) VALUES (?, ?, 0, 0, 0)",
          channel,
          memberId);
    }
    assertThat(leave(owner, alone).status()).isEqualTo(204);
    assertThat(leave(owner, open).status()).isEqualTo(204);
    assertThat(join(member, open).status()).isEqualTo(204);

    assertThat(owner.delete("/api/workspaces/" + workspace.id() + "/members/" + memberId).status())
        .isEqualTo(204);

    assertThat(conversations(alone)).isZero();
    assertThat(conversations(shared)).isEqualTo(1);
    assertThat(conversations(open)).isEqualTo(1);
  }

  @Test
  void AC_F22_4_ワークスペースから退出して0人になったプライベートは消える() {
    TestBrowser owner = signedUp();
    TestBrowser member = signedUp();
    Workspace workspace = createWorkspace(owner, "開発");
    TestWorkspaces.join(owner, workspace.id(), member);
    long alone = createChannel(owner, workspace, "alone", true);
    db.execute(
        "INSERT INTO conversation_members (conversation_id, user_id, joined_seq, read_seq,"
            + " max_read_seq) VALUES (?, ?, 0, 0, 0)",
        alone,
        userId(member));
    assertThat(leave(owner, alone).status()).isEqualTo(204);

    assertThat(member.delete("/api/workspaces/" + workspace.id() + "/members/me").status())
        .isEqualTo(204);

    assertThat(conversations(alone)).isZero();
  }

  @Test
  void AC_F22_4_退会の前の確認に自分だけのプライベートが出て_退会すると消える() {
    TestBrowser owner = signedUp();
    TestBrowser member = signedUp();
    Workspace workspace = createWorkspace(owner, "開発");
    TestWorkspaces.join(owner, workspace.id(), member);
    long alone = createChannel(owner, workspace, "alone", true);
    long shared = createChannel(owner, workspace, "shared", true);
    long memberId = userId(member);
    for (long channel : new long[] {alone, shared}) {
      db.execute(
          "INSERT INTO conversation_members (conversation_id, user_id, joined_seq, read_seq,"
              + " max_read_seq) VALUES (?, ?, 0, 0, 0)",
          channel,
          memberId);
    }
    assertThat(leave(owner, alone).status()).isEqualTo(204);

    Response check = member.get("/api/me/withdrawal");
    Response withdrawn = member.post("/api/me/withdrawal", Map.of("password", PASSWORD));

    assertThat(check.status()).isEqualTo(200);
    assertThat(check.json().get("vanishingChannels").toString())
        .isEqualTo(
            "[{\"conversationId\":"
                + alone
                + ",\"name\":\"alone\",\"workspaceId\":"
                + workspace.id()
                + ",\"workspaceName\":\"開発\"}]");
    assertThat(withdrawn.status()).isEqualTo(204);
    assertThat(conversations(alone)).isZero();
    assertThat(conversations(shared)).isEqualTo(1);
  }

  @Test
  void F_12_キックされた人が戻ると_入るのはgeneralだけ() {
    TestBrowser owner = signedUp();
    TestBrowser member = signedUp();
    Workspace workspace = createWorkspace(owner, "開発");
    TestWorkspaces.join(owner, workspace.id(), member);
    long channel = createChannel(owner, workspace, "dev", false);
    assertThat(join(member, channel).status()).isEqualTo(204);
    long memberId = userId(member);
    assertThat(owner.delete("/api/workspaces/" + workspace.id() + "/members/" + memberId).status())
        .isEqualTo(204);

    TestWorkspaces.join(owner, workspace.id(), member);

    assertThat(sidebarNames(member, workspace)).containsExactly("general");
    assertThat(participantRows(channel, memberId)).isZero();
  }

  @Test
  void サイドバーは参加しているチャンネルだけを_generalを先頭に名前の順で返す() {
    TestBrowser owner = signedUp();
    TestBrowser member = signedUp();
    TestBrowser stranger = signedUp();
    Workspace workspace = createWorkspace(owner, "開発");
    TestWorkspaces.join(owner, workspace.id(), member);
    long zeta = createChannel(owner, workspace, "zeta", false);
    long secret = createChannel(owner, workspace, "secret", true);
    long beta = createChannel(owner, workspace, "beta", false);
    db.execute("UPDATE conversations SET last_seq = 3 WHERE id = ?", zeta);
    db.execute("UPDATE conversation_members SET is_muted = true WHERE conversation_id = ?", secret);
    assertThat(join(member, zeta).status()).isEqualTo(204);

    Response response = owner.get("/api/workspaces/" + workspace.id() + "/sidebar");

    assertThat(response.status()).isEqualTo(200);
    assertThat(response.json().get("channels").toString())
        .isEqualTo(
            "[{\"conversationId\":"
                + workspace.general()
                + ",\"name\":\"general\",\"isPrivate\":false,\"isGeneral\":true,\"isMuted\":false,\"hasUnread\":false,\"mentionCount\":0,\"lastSeq\":0},"
                + "{\"conversationId\":"
                + beta
                + ",\"name\":\"beta\",\"isPrivate\":false,\"isGeneral\":false,\"isMuted\":false,\"hasUnread\":false,\"mentionCount\":0,\"lastSeq\":0},"
                + "{\"conversationId\":"
                + secret
                + ",\"name\":\"secret\",\"isPrivate\":true,\"isGeneral\":false,\"isMuted\":true,\"hasUnread\":false,\"mentionCount\":0,\"lastSeq\":0},"
                + "{\"conversationId\":"
                + zeta
                + ",\"name\":\"zeta\",\"isPrivate\":false,\"isGeneral\":false,\"isMuted\":false,\"hasUnread\":false,\"mentionCount\":0,\"lastSeq\":3}]");
    assertThat(sidebarNames(member, workspace)).containsExactly("general", "zeta");
    assertCode(stranger.get("/api/workspaces/" + workspace.id() + "/sidebar"), 404, "NOT_FOUND");
  }

  @Test
  void AC_F22_4_キックとプライベートのほかの参加者の退出が同時でも_0人になれば消える() throws Exception {
    // ほかの参加者の退出と同じく、会話の行を押さえて参加の行を消す接続を、別のスレッドで開いておく
    TestBrowser owner = signedUp();
    TestBrowser member = signedUp();
    Workspace workspace = createWorkspace(owner, "開発");
    TestWorkspaces.join(owner, workspace.id(), member);
    long secret = createChannel(owner, workspace, "secret", true);
    long ownerId = userId(owner);
    long memberId = userId(member);
    db.execute(
        "INSERT INTO conversation_members (conversation_id, user_id, joined_seq, read_seq,"
            + " max_read_seq) VALUES (?, ?, 0, 0, 0)",
        secret,
        memberId);
    CountDownLatch locked = new CountDownLatch(1);
    CountDownLatch release = new CountDownLatch(1);
    CompletableFuture<Void> leaving =
        CompletableFuture.runAsync(() ->
            db.transaction(configuration -> {
              DSLContext tx = configuration.dsl();
              tx.execute("SELECT 1 FROM conversations WHERE id = ? FOR UPDATE", secret);
              tx.execute(
                  "DELETE FROM conversation_members WHERE conversation_id = ? AND user_id = ?",
                  secret,
                  ownerId);
              locked.countDown();
              release.await();
            }));
    assertThat(locked.await(10, TimeUnit.SECONDS)).isTrue();

    CompletableFuture<Response> kicking =
        CompletableFuture.supplyAsync(
            () -> owner.delete("/api/workspaces/" + workspace.id() + "/members/" + memberId));
    awaitLockWait("%conversations%");
    release.countDown();

    // キックは退出の確定を待ってから数えるので、残りが0人だと分かる
    leaving.get(10, TimeUnit.SECONDS);
    assertThat(kicking.get(10, TimeUnit.SECONDS).status()).isEqualTo(204);
    assertThat(conversations(secret)).isZero();
  }

  @Test
  void キックと同時に参加しようとしても_キックが先に確定すれば参加しない() throws Exception {
    // キックと同じく、メンバーの行を消した接続を、別のスレッドで開いておく
    TestBrowser owner = signedUp();
    TestBrowser member = signedUp();
    Workspace workspace = createWorkspace(owner, "開発");
    TestWorkspaces.join(owner, workspace.id(), member);
    long channel = createChannel(owner, workspace, "dev", false);
    long memberId = userId(member);
    CountDownLatch locked = new CountDownLatch(1);
    CountDownLatch release = new CountDownLatch(1);
    CompletableFuture<Void> kicking =
        CompletableFuture.runAsync(() ->
            db.transaction(configuration -> {
              DSLContext tx = configuration.dsl();
              tx.execute(
                  "DELETE FROM workspace_members WHERE workspace_id = ? AND user_id = ?",
                  workspace.id(),
                  memberId);
              locked.countDown();
              release.await();
            }));
    assertThat(locked.await(10, TimeUnit.SECONDS)).isTrue();

    CompletableFuture<Response> joining =
        CompletableFuture.supplyAsync(() -> join(member, channel));
    awaitLockWait("%workspace_members%");
    release.countDown();

    kicking.get(10, TimeUnit.SECONDS);
    assertCode(joining.get(10, TimeUnit.SECONDS), 404, "NOT_FOUND");
    assertThat(participantRows(channel, memberId)).isZero();
  }

  @Test
  void AC_C_1_ログインしていなければ_どれも401() {
    TestBrowser owner = signedUp();
    Workspace workspace = createWorkspace(owner, "開発");
    TestBrowser browser = new TestBrowser(port);
    Map<String, Object> body = new HashMap<>();
    body.put("name", "dev");

    assertCode(browser.get(channelsPath(workspace)), 401, "UNAUTHENTICATED");
    assertCode(browser.post(channelsPath(workspace), body), 401, "UNAUTHENTICATED");
    assertCode(
        browser.get("/api/workspaces/" + workspace.id() + "/sidebar"), 401, "UNAUTHENTICATED");
    assertCode(join(browser, workspace.general()), 401, "UNAUTHENTICATED");
    assertCode(leave(browser, workspace.general()), 401, "UNAUTHENTICATED");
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
