package com.okimoto.chat.channel;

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
import org.jooq.DSLContext;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.SpringBootTest.WebEnvironment;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.context.annotation.Import;
import org.springframework.test.context.ActiveProfiles;
import tools.jackson.databind.JsonNode;

/**
 * チャンネルの編集・削除・公開の切替・招待・参加者の管理（docs/api.md 2.3、docs/features.md F-21・F-23〜F-27）
 *
 * <p>参加していないプライベートは、オーナーにも見えない（404）。見えるが権限がないときは 403（1.3）
 */
@Import(TestcontainersConfiguration.class)
@SpringBootTest(webEnvironment = WebEnvironment.RANDOM_PORT)
@ActiveProfiles("test")
class ChannelAdminApiTest {

  private static final AtomicLong NAMES = new AtomicLong();

  @LocalServerPort private int port;
  @Autowired private DSLContext db;

  private TestBrowser signedUp(String displayName) {
    TestBrowser browser = new TestBrowser(port);
    String username = "a" + Long.toString(System.nanoTime(), 36) + NAMES.incrementAndGet();
    assertThat(
            browser
                .post("/api/auth/signup", Map.of("username", username, "password", "correct horse"))
                .status())
        .isEqualTo(201);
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

  /** オーナーとメンバー2人のワークスペース */
  private record Team(
      long workspace, long general, TestBrowser owner, TestBrowser alice, TestBrowser bob) {}

  private Team team() {
    TestBrowser owner = signedUp("オーナー");
    TestBrowser alice = signedUp("アリス");
    TestBrowser bob = signedUp("ボブ");
    Response created = owner.post("/api/workspaces", Map.of("name", "開発"));
    assertThat(created.status()).isEqualTo(201);
    long workspace = created.json().get("id").asLong();
    TestWorkspaces.join(owner, workspace, alice);
    TestWorkspaces.join(owner, workspace, bob);
    return new Team(workspace, created.json().get("generalChannelId").asLong(), owner, alice, bob);
  }

  private static long createChannel(Team team, String name, boolean isPrivate) {
    Response response =
        team.owner()
            .post(
                "/api/workspaces/" + team.workspace() + "/channels",
                Map.of("name", name, "isPrivate", isPrivate));
    assertThat(response.status()).isEqualTo(201);
    return response.json().get("conversationId").asLong();
  }

  private static String path(long channel) {
    return "/api/channels/" + channel;
  }

  private static Response invite(TestBrowser browser, long channel, long... userIds) {
    List<Long> ids = new ArrayList<>();
    for (long id : userIds) {
      ids.add(id);
    }
    return browser.post(path(channel) + "/members", Map.of("userIds", ids));
  }

  private static Response remove(TestBrowser browser, long channel, long userId) {
    return browser.delete(path(channel) + "/members/" + userId);
  }

  private static Response visibility(TestBrowser browser, long channel, boolean isPrivate) {
    return browser.put(path(channel) + "/visibility", Map.of("isPrivate", isPrivate));
  }

  private static List<String> names(TestBrowser browser, long workspace) {
    Response response = browser.get("/api/workspaces/" + workspace + "/channels");
    assertThat(response.status()).isEqualTo(200);
    List<String> names = new ArrayList<>();
    response.json().forEach(c -> names.add(c.get("name").asString()));
    return names;
  }

  private static List<String> sidebarNames(TestBrowser browser, long workspace) {
    Response response = browser.get("/api/workspaces/" + workspace + "/sidebar");
    assertThat(response.status()).isEqualTo(200);
    List<String> names = new ArrayList<>();
    response.json().get("channels").forEach(c -> names.add(c.get("name").asString()));
    return names;
  }

  private static List<String> participantNames(TestBrowser browser, long channel) {
    Response response = browser.get(path(channel) + "/members");
    assertThat(response.status()).isEqualTo(200);
    List<String> names = new ArrayList<>();
    response.json().forEach(m -> names.add(m.get("displayName").asString()));
    return names;
  }

  private long participantRows(long channel, long userId) {
    return count(
        "SELECT count(*) FROM conversation_members WHERE conversation_id = ? AND user_id = ?",
        channel,
        userId);
  }

  private long conversations(long channel) {
    return count("SELECT count(*) FROM conversations WHERE id = ?", channel);
  }

  private static void assertCode(Response response, int status, String code) {
    assertThat(response.status()).isEqualTo(status);
    assertThat(response.json().get("code").asString()).isEqualTo(code);
  }

  @Test
  void AC_F25_1_オーナーは名前と説明を変えられ_送った項目だけが変わる() {
    Team team = team();
    long channel = createChannel(team, "dev", false);

    Response renamed =
        team.owner().patch(path(channel), Map.of("name", " New ", "description", " 開発の相談 "));
    Response described = team.owner().patch(path(channel), Map.of("description", "変えた"));

    assertThat(renamed.status()).isEqualTo(200);
    assertThat(renamed.json().toString())
        .isEqualTo(
            "{\"conversationId\":"
                + channel
                + ",\"name\":\"new\",\"description\":\"開発の相談\",\"isPrivate\":false"
                + ",\"isGeneral\":false,\"memberCount\":1,\"joined\":true}");
    assertThat(described.status()).isEqualTo(200);
    assertThat(described.json().get("name").asString()).isEqualTo("new");
    assertThat(names(team.alice(), team.workspace())).containsExactly("general", "new");
  }

  @Test
  void AC_F25_2_決まりの外の名前と説明_使われている名前には変えられず_メンバーは変えられない() {
    Team team = team();
    long channel = createChannel(team, "dev", false);
    createChannel(team, "taken", false);

    Response invalid =
        team.owner().patch(path(channel), Map.of("name", "a#b", "description", "あ".repeat(251)));

    assertCode(invalid, 400, "VALIDATION_ERROR");
    assertThat(invalid.json().get("errors").toString())
        .isEqualTo(
            "[{\"field\":\"name\",\"code\":\"INVALID_FORMAT\"},"
                + "{\"field\":\"description\",\"code\":\"TOO_LONG\"}]");
    assertCode(
        team.owner().patch(path(channel), Map.of("name", "TAKEN")), 409, "CHANNEL_NAME_TAKEN");
    assertCode(team.alice().patch(path(channel), Map.of("name", "mine")), 403, "FORBIDDEN");
    assertThat(names(team.owner(), team.workspace())).containsExactly("general", "dev", "taken");
  }

  @Test
  void AC_F25_2_AC_F21_3_AC_F24_3_オーナーも_参加していないプライベートは変えられず404() {
    Team team = team();
    long secret = createChannel(team, "secret", true);
    assertThat(invite(team.owner(), secret, userId(team.alice())).status()).isEqualTo(204);
    assertThat(team.owner().delete(path(secret) + "/members/me").status()).isEqualTo(204);

    assertCode(team.owner().patch(path(secret), Map.of("name", "x")), 404, "NOT_FOUND");
    assertCode(visibility(team.owner(), secret, false), 404, "NOT_FOUND");
    assertCode(team.owner().delete(path(secret)), 404, "NOT_FOUND");
    assertThat(conversations(secret)).isEqualTo(1);
  }

  @Test
  void AC_F26_2_generalは説明だけを変えられ_名前の変更_削除_非公開化_参加者を外すことは409() {
    Team team = team();
    long general = team.general();

    Response described = team.owner().patch(path(general), Map.of("description", "全員の連絡"));

    assertThat(described.status()).isEqualTo(200);
    assertThat(described.json().get("description").asString()).isEqualTo("全員の連絡");
    assertCode(team.owner().patch(path(general), Map.of("name", "all")), 409, "GENERAL_CHANNEL");
    assertCode(team.owner().delete(path(general)), 409, "GENERAL_CHANNEL");
    assertCode(visibility(team.owner(), general, true), 409, "GENERAL_CHANNEL");
    assertCode(remove(team.owner(), general, userId(team.alice())), 409, "GENERAL_CHANNEL");
    assertThat(names(team.alice(), team.workspace()).getFirst()).isEqualTo("general");
    assertThat(participantRows(general, userId(team.alice()))).isEqualTo(1);
  }

  @Test
  void AC_F21_3_オーナーは参加していないパブリックも削除でき_一覧から消え_名前をまた使える() {
    Team team = team();
    long channel = createChannel(team, "dev", false);
    assertThat(team.alice().post(path(channel) + "/join").status()).isEqualTo(204);
    assertThat(team.owner().delete(path(channel) + "/members/me").status()).isEqualTo(204);

    assertCode(team.alice().delete(path(channel)), 403, "FORBIDDEN");
    assertThat(team.owner().delete(path(channel)).status()).isEqualTo(204);

    assertThat(conversations(channel)).isZero();
    assertThat(sidebarNames(team.alice(), team.workspace())).containsExactly("general");
    assertThat(createChannel(team, "dev", false)).isNotEqualTo(channel);
  }

  @Test
  void AC_F24_1_非公開を公開にすると_全員の一覧に出て参加できる() {
    Team team = team();
    long secret = createChannel(team, "secret", true);

    assertThat(visibility(team.owner(), secret, false).status()).isEqualTo(204);

    assertThat(names(team.alice(), team.workspace())).containsExactly("general", "secret");
    assertThat(team.alice().post(path(secret) + "/join").status()).isEqualTo(204);
  }

  @Test
  void AC_F24_2_公開を非公開にすると_参加していない人の一覧から消えて参加できず_参加者は変わらない() {
    Team team = team();
    long channel = createChannel(team, "dev", false);
    assertThat(team.alice().post(path(channel) + "/join").status()).isEqualTo(204);

    assertThat(visibility(team.owner(), channel, true).status()).isEqualTo(204);

    assertThat(names(team.bob(), team.workspace())).containsExactly("general");
    assertCode(team.bob().post(path(channel) + "/join"), 404, "NOT_FOUND");
    assertThat(sidebarNames(team.alice(), team.workspace())).containsExactly("general", "dev");
    assertThat(participantNames(team.alice(), channel)).containsExactly("オーナー", "アリス");
  }

  @Test
  void AC_F24_3_メンバーと_参加していないオーナーは切り替えられず403_送らなければ400() {
    Team team = team();
    long channel = createChannel(team, "dev", false);
    assertThat(team.alice().post(path(channel) + "/join").status()).isEqualTo(204);

    assertCode(visibility(team.alice(), channel, true), 403, "FORBIDDEN");
    assertThat(team.owner().delete(path(channel) + "/members/me").status()).isEqualTo(204);
    assertCode(visibility(team.owner(), channel, true), 403, "FORBIDDEN");
    Response missing = team.owner().put(path(channel) + "/visibility", Map.of());
    assertCode(missing, 400, "VALIDATION_ERROR");
    assertThat(missing.json().get("errors").toString())
        .isEqualTo("[{\"field\":\"isPrivate\",\"code\":\"REQUIRED\"}]");
    assertThat(names(team.bob(), team.workspace())).containsExactly("general", "dev");
  }

  @Test
  void AC_F23_1_参加者なら誰でも複数人を招待でき_サイドバーに出て_既読の位置は今の変更番号() {
    Team team = team();
    long secret = createChannel(team, "secret", true);
    assertThat(invite(team.owner(), secret, userId(team.alice())).status()).isEqualTo(204);
    db.execute("UPDATE conversations SET last_seq = 7 WHERE id = ?", secret);
    TestBrowser carol = signedUp("キャロル");
    TestWorkspaces.join(team.owner(), team.workspace(), carol);

    // メンバー（オーナーでない参加者）が、2人を一度に招待する
    assertThat(invite(team.alice(), secret, userId(team.bob()), userId(carol)).status())
        .isEqualTo(204);

    assertThat(sidebarNames(team.bob(), team.workspace())).containsExactly("general", "secret");
    assertThat(sidebarNames(carol, team.workspace())).containsExactly("general", "secret");
    assertThat(
            count(
                "SELECT count(*) FROM conversation_members WHERE conversation_id = ? AND user_id = ?"
                    + " AND joined_seq = 7 AND read_seq = 7 AND max_read_seq = 7",
                secret,
                userId(team.bob())))
        .isEqualTo(1);
  }

  @Test
  void AC_F23_2_参加済みの人を招待しても何もせず_同時に同じ人を招待しても1件() throws Exception {
    Team team = team();
    long secret = createChannel(team, "secret", true);
    long aliceId = userId(team.alice());
    TestBrowser other = team.owner().copy();

    CompletableFuture<Response> first =
        CompletableFuture.supplyAsync(() -> invite(team.owner(), secret, aliceId));
    CompletableFuture<Response> second =
        CompletableFuture.supplyAsync(() -> invite(other, secret, aliceId));

    assertThat(first.get(10, TimeUnit.SECONDS).status()).isEqualTo(204);
    assertThat(second.get(10, TimeUnit.SECONDS).status()).isEqualTo(204);
    assertThat(invite(team.owner(), secret, aliceId, userId(team.owner())).status()).isEqualTo(204);
    assertThat(participantRows(secret, aliceId)).isEqualTo(1);
    assertThat(participantNames(team.owner(), secret)).containsExactly("オーナー", "アリス");
  }

  @Test
  void AC_F23_3_参加していない人はオーナーでも招待できず404_パブリックへの招待は403() {
    Team team = team();
    long secret = createChannel(team, "secret", true);
    assertThat(invite(team.owner(), secret, userId(team.alice())).status()).isEqualTo(204);
    assertThat(team.owner().delete(path(secret) + "/members/me").status()).isEqualTo(204);
    long open = createChannel(team, "open", false);

    assertCode(invite(team.owner(), secret, userId(team.owner())), 404, "NOT_FOUND");
    assertCode(invite(team.bob(), secret, userId(team.bob())), 404, "NOT_FOUND");
    assertCode(invite(team.owner(), open, userId(team.bob())), 403, "FORBIDDEN");
    assertThat(participantNames(team.alice(), secret)).containsExactly("アリス");
  }

  @Test
  void AC_F23_4_一度に招待できるのは100人までで_101人は400_同じ人は1人と数える() {
    Team team = team();
    long secret = createChannel(team, "secret", true);
    long aliceId = userId(team.alice());
    long[] hundred = new long[100];
    long[] hundredAndOne = new long[101];
    long[] sameAlice = new long[101];
    for (int i = 0; i < 101; i++) {
      // メンバーでない ID（大きな数）は、件数の確かめを通ったあとで 404 になる
      if (i < 100) {
        hundred[i] = 9_000_000L + i;
      }
      hundredAndOne[i] = 9_000_000L + i;
      sameAlice[i] = aliceId;
    }

    Response tooMany = invite(team.owner(), secret, hundredAndOne);

    assertCode(tooMany, 400, "VALIDATION_ERROR");
    assertThat(tooMany.json().get("errors").toString())
        .isEqualTo("[{\"field\":\"userIds\",\"code\":\"TOO_MANY\"}]");
    assertCode(invite(team.owner(), secret, hundred), 404, "NOT_FOUND");
    assertThat(invite(team.owner(), secret, sameAlice).status()).isEqualTo(204);
    assertThat(participantNames(team.owner(), secret)).containsExactly("オーナー", "アリス");
  }

  @Test
  void AC_C_4_ワークスペースのメンバーでない人は招待できず_だれも入らない() {
    Team team = team();
    long secret = createChannel(team, "secret", true);
    TestBrowser stranger = signedUp("よその人");

    assertCode(
        invite(team.owner(), secret, userId(team.alice()), userId(stranger)), 404, "NOT_FOUND");
    Response empty = team.owner().post(path(secret) + "/members", Map.of("userIds", List.of()));

    assertCode(empty, 400, "VALIDATION_ERROR");
    assertThat(empty.json().get("errors").toString())
        .isEqualTo("[{\"field\":\"userIds\",\"code\":\"REQUIRED\"}]");
    assertCode(team.owner().post(path(secret) + "/members", Map.of()), 400, "VALIDATION_ERROR");
    assertThat(participantNames(team.owner(), secret)).containsExactly("オーナー");
    assertCode(stranger.get(path(secret) + "/members"), 404, "NOT_FOUND");
  }

  @Test
  void AC_F27_1_参加者は参加者の一覧を見られ_オーナーが先頭で_あとは表示名の順() {
    Team team = team();
    long channel = createChannel(team, "dev", false);
    assertThat(team.bob().post(path(channel) + "/join").status()).isEqualTo(204);
    assertThat(team.alice().post(path(channel) + "/join").status()).isEqualTo(204);

    Response response = team.bob().get(path(channel) + "/members");

    assertThat(response.status()).isEqualTo(200);
    JsonNode first = response.json().get(0);
    assertThat(first.get("role").asString()).isEqualTo("owner");
    assertThat(first.get("id").asLong()).isEqualTo(userId(team.owner()));
    assertThat(participantNames(team.bob(), channel)).containsExactly("オーナー", "アリス", "ボブ");
  }

  @Test
  void AC_F27_1_参加していない人は_パブリックなら403_プライベートなら404() {
    Team team = team();
    long channel = createChannel(team, "dev", false);
    long secret = createChannel(team, "secret", true);

    assertCode(team.alice().get(path(channel) + "/members"), 403, "FORBIDDEN");
    assertCode(team.alice().get(path(secret) + "/members"), 404, "NOT_FOUND");
  }

  @Test
  void AC_F27_2_参加しているオーナーは自分のほかの人を外せ_外された人はパブリックならまた参加できる() {
    Team team = team();
    long channel = createChannel(team, "dev", false);
    long aliceId = userId(team.alice());
    assertThat(team.alice().post(path(channel) + "/join").status()).isEqualTo(204);

    assertThat(remove(team.owner(), channel, aliceId).status()).isEqualTo(204);

    assertThat(participantRows(channel, aliceId)).isZero();
    assertThat(sidebarNames(team.alice(), team.workspace())).containsExactly("general");
    assertThat(team.alice().post(path(channel) + "/join").status()).isEqualTo(204);
  }

  @Test
  void AC_F27_2_メンバーと_参加していないオーナーは外せず403_自分も403_参加していない人は404() {
    Team team = team();
    long channel = createChannel(team, "dev", false);
    long ownerId = userId(team.owner());
    long aliceId = userId(team.alice());
    assertThat(team.alice().post(path(channel) + "/join").status()).isEqualTo(204);

    assertCode(remove(team.alice(), channel, ownerId), 403, "FORBIDDEN");
    assertCode(remove(team.owner(), channel, ownerId), 403, "FORBIDDEN");
    assertCode(remove(team.owner(), channel, userId(team.bob())), 404, "NOT_FOUND");
    assertThat(team.owner().delete(path(channel) + "/members/me").status()).isEqualTo(204);
    assertCode(remove(team.owner(), channel, aliceId), 403, "FORBIDDEN");
    assertThat(participantRows(channel, aliceId)).isEqualTo(1);
  }

  @Test
  void AC_F15_4_キックされて戻った人は_以前のプライベートに入っていない() {
    Team team = team();
    long secret = createChannel(team, "secret", true);
    long aliceId = userId(team.alice());
    assertThat(invite(team.owner(), secret, aliceId).status()).isEqualTo(204);
    assertThat(
            team.owner()
                .delete("/api/workspaces/" + team.workspace() + "/members/" + aliceId)
                .status())
        .isEqualTo(204);

    TestWorkspaces.join(team.owner(), team.workspace(), team.alice());

    assertThat(sidebarNames(team.alice(), team.workspace())).containsExactly("general");
    assertThat(names(team.alice(), team.workspace())).containsExactly("general");
    assertThat(participantNames(team.owner(), secret)).containsExactly("オーナー");
  }

  @Test
  void 最後の1人の退出が先に確定すれば_同時の招待は404で_だれも入らない() throws Exception {
    // 最後の1人の退出と同じく、会話の行を押さえてチャンネルを消す接続を、別のスレッドで開いておく
    Team team = team();
    long secret = createChannel(team, "secret", true);
    long aliceId = userId(team.alice());
    CountDownLatch locked = new CountDownLatch(1);
    CountDownLatch release = new CountDownLatch(1);
    CompletableFuture<Void> leaving =
        CompletableFuture.runAsync(() ->
            db.transaction(configuration -> {
              DSLContext tx = configuration.dsl();
              tx.execute("SELECT 1 FROM conversations WHERE id = ? FOR UPDATE", secret);
              tx.execute("DELETE FROM conversations WHERE id = ?", secret);
              locked.countDown();
              release.await();
            }));
    assertThat(locked.await(10, TimeUnit.SECONDS)).isTrue();

    CompletableFuture<Response> inviting =
        CompletableFuture.supplyAsync(() -> invite(team.owner(), secret, aliceId));
    awaitLockWait("%conversations%");
    release.countDown();

    leaving.get(10, TimeUnit.SECONDS);
    assertCode(inviting.get(10, TimeUnit.SECONDS), 404, "NOT_FOUND");
    assertThat(participantRows(secret, aliceId)).isZero();
  }

  @Test
  void キックが先に確定すれば_同時の招待は404で_キックされた人は入らない() throws Exception {
    // キックと同じく、メンバーの行を消した接続を、別のスレッドで開いておく
    Team team = team();
    long secret = createChannel(team, "secret", true);
    long aliceId = userId(team.alice());
    CountDownLatch locked = new CountDownLatch(1);
    CountDownLatch release = new CountDownLatch(1);
    CompletableFuture<Void> kicking =
        CompletableFuture.runAsync(() ->
            db.transaction(configuration -> {
              DSLContext tx = configuration.dsl();
              tx.execute(
                  "DELETE FROM workspace_members WHERE workspace_id = ? AND user_id = ?",
                  team.workspace(),
                  aliceId);
              locked.countDown();
              release.await();
            }));
    assertThat(locked.await(10, TimeUnit.SECONDS)).isTrue();

    CompletableFuture<Response> inviting =
        CompletableFuture.supplyAsync(() -> invite(team.owner(), secret, aliceId));
    awaitLockWait("%workspace_members%");
    release.countDown();

    kicking.get(10, TimeUnit.SECONDS);
    assertCode(inviting.get(10, TimeUnit.SECONDS), 404, "NOT_FOUND");
    assertThat(participantRows(secret, aliceId)).isZero();
  }

  /** 別のスレッドで、{@code sql} を流したまま確定を待たせる接続 */
  private record Held(CompletableFuture<Void> done, CountDownLatch release) {}

  private Held hold(String[] sqls, Object... bindings) throws Exception {
    CountDownLatch locked = new CountDownLatch(1);
    CountDownLatch release = new CountDownLatch(1);
    CompletableFuture<Void> done =
        CompletableFuture.runAsync(() ->
            db.transaction(configuration -> {
              DSLContext tx = configuration.dsl();
              for (String sql : sqls) {
                tx.execute(sql, bindings);
              }
              locked.countDown();
              release.await();
            }));
    assertThat(locked.await(10, TimeUnit.SECONDS)).isTrue();
    return new Held(done, release);
  }

  @Test
  void AC_F24_2_非公開への切替が先に確定すれば_同時の参加は404で入らない() throws Exception {
    // 切替と同じく、会話の行を押さえて非公開に変えた接続を開いておく
    Team team = team();
    long channel = createChannel(team, "dev", false);
    Held switching =
        hold(
            new String[] {
              "SELECT 1 FROM conversations WHERE id = " + channel + " FOR UPDATE",
              "UPDATE channels SET is_private = true WHERE conversation_id = " + channel
            });

    CompletableFuture<Response> joining =
        CompletableFuture.supplyAsync(() -> team.alice().post(path(channel) + "/join"));
    awaitLockWait("%conversations%");
    switching.release().countDown();

    switching.done().get(10, TimeUnit.SECONDS);
    assertCode(joining.get(10, TimeUnit.SECONDS), 404, "NOT_FOUND");
    assertThat(participantRows(channel, userId(team.alice()))).isZero();
  }

  @Test
  void AC_F24_2_切替は_参加と同じ会話の行を押さえ_同時の参加の確定を待つ() throws Exception {
    // 参加と同じく、会話の行を FOR SHARE で押さえた接続を開いておく
    Team team = team();
    long channel = createChannel(team, "dev", false);
    Held joining =
        hold(new String[] {"SELECT 1 FROM conversations WHERE id = " + channel + " FOR SHARE"});

    CompletableFuture<Response> switching =
        CompletableFuture.supplyAsync(() -> visibility(team.owner(), channel, true));
    awaitLockWait("%conversations%");
    joining.release().countDown();

    joining.done().get(10, TimeUnit.SECONDS);
    assertThat(switching.get(10, TimeUnit.SECONDS).status()).isEqualTo(204);
  }

  @Test
  void AC_F22_4_非公開への切替と最後の1人の退出が同時でも_0人のプライベートは残らない() throws Exception {
    Team team = team();
    long channel = createChannel(team, "dev", false);
    Held switching =
        hold(
            new String[] {
              "SELECT 1 FROM conversations WHERE id = " + channel + " FOR UPDATE",
              "UPDATE channels SET is_private = true WHERE conversation_id = " + channel
            });

    CompletableFuture<Response> leaving =
        CompletableFuture.supplyAsync(() -> team.owner().delete(path(channel) + "/members/me"));
    awaitLockWait("%conversations%");
    switching.release().countDown();

    switching.done().get(10, TimeUnit.SECONDS);
    assertThat(leaving.get(10, TimeUnit.SECONDS).status()).isEqualTo(204);
    assertThat(conversations(channel)).isZero();
  }

  @Test
  void 公開への切替が先に確定すれば_同時の招待は403で入らない() throws Exception {
    Team team = team();
    long secret = createChannel(team, "secret", true);
    long aliceId = userId(team.alice());
    Held switching =
        hold(
            new String[] {
              "SELECT 1 FROM conversations WHERE id = " + secret + " FOR UPDATE",
              "UPDATE channels SET is_private = false WHERE conversation_id = " + secret
            });

    CompletableFuture<Response> inviting =
        CompletableFuture.supplyAsync(() -> invite(team.owner(), secret, aliceId));
    awaitLockWait("%conversations%");
    switching.release().countDown();

    switching.done().get(10, TimeUnit.SECONDS);
    assertCode(inviting.get(10, TimeUnit.SECONDS), 403, "FORBIDDEN");
    assertThat(participantRows(secret, aliceId)).isZero();
  }

  @Test
  void AC_F21_3_同時に削除すると_後から確定するほうは404() throws Exception {
    Team team = team();
    long channel = createChannel(team, "dev", false);
    Held deleting =
        hold(
            new String[] {
              "SELECT 1 FROM conversations WHERE id = " + channel + " FOR UPDATE",
              "DELETE FROM conversations WHERE id = " + channel
            });

    CompletableFuture<Response> second =
        CompletableFuture.supplyAsync(() -> team.owner().delete(path(channel)));
    awaitLockWait("%conversations%");
    deleting.release().countDown();

    deleting.done().get(10, TimeUnit.SECONDS);
    assertCode(second.get(10, TimeUnit.SECONDS), 404, "NOT_FOUND");
  }

  @Test
  void AC_F25_1_削除が先に確定すれば_同時の編集は404() throws Exception {
    Team team = team();
    long channel = createChannel(team, "dev", false);
    Held deleting =
        hold(
            new String[] {
              "SELECT 1 FROM conversations WHERE id = " + channel + " FOR UPDATE",
              "DELETE FROM conversations WHERE id = " + channel
            });

    CompletableFuture<Response> editing =
        CompletableFuture.supplyAsync(
            () -> team.owner().patch(path(channel), Map.of("description", "変えた")));
    awaitLockWait("%conversations%");
    deleting.release().countDown();

    deleting.done().get(10, TimeUnit.SECONDS);
    assertCode(editing.get(10, TimeUnit.SECONDS), 404, "NOT_FOUND");
  }

  @Test
  void AC_C_1_ログインしていなければ_どれも401() {
    Team team = team();
    long channel = createChannel(team, "dev", false);
    TestBrowser browser = new TestBrowser(port);

    assertCode(browser.patch(path(channel), Map.of("name", "x")), 401, "UNAUTHENTICATED");
    assertCode(browser.delete(path(channel)), 401, "UNAUTHENTICATED");
    assertCode(visibility(browser, channel, true), 401, "UNAUTHENTICATED");
    assertCode(browser.get(path(channel) + "/members"), 401, "UNAUTHENTICATED");
    assertCode(invite(browser, channel, 1), 401, "UNAUTHENTICATED");
    assertCode(remove(browser, channel, 1), 401, "UNAUTHENTICATED");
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
