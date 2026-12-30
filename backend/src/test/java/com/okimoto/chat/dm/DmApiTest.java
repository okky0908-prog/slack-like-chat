package com.okimoto.chat.dm;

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
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicLong;
import java.util.stream.IntStream;
import org.jooq.DSLContext;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.SpringBootTest.WebEnvironment;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.context.annotation.Import;
import org.springframework.test.context.ActiveProfiles;
import tools.jackson.databind.JsonNode;

/** DM（docs/api.md 2.3・3.2、docs/features.md F-31、docs/database.md 3章 dms） */
@Import(TestcontainersConfiguration.class)
@SpringBootTest(webEnvironment = WebEnvironment.RANDOM_PORT)
@ActiveProfiles("test")
class DmApiTest {

  private static final AtomicLong NAMES = new AtomicLong();
  private static final String PASSWORD = "correct horse";

  @LocalServerPort private int port;
  @Autowired private DSLContext db;

  private TestBrowser signedUp() {
    TestBrowser browser = new TestBrowser(port);
    String username = "d" + Long.toString(System.nanoTime(), 36) + NAMES.incrementAndGet();
    assertThat(
            browser
                .post("/api/auth/signup", Map.of("username", username, "password", PASSWORD))
                .status())
        .isEqualTo(201);
    return browser;
  }

  private static long userId(TestBrowser browser) {
    return browser.get("/api/me").json().get("id").asLong();
  }

  /** オーナーと、メンバー2人のワークスペース */
  private record Team(long id, TestBrowser owner, TestBrowser alice, TestBrowser bob) {}

  private Team team() {
    TestBrowser owner = signedUp();
    long id = workspace(owner);
    TestBrowser alice = signedUp();
    TestBrowser bob = signedUp();
    TestWorkspaces.join(owner, id, alice);
    TestWorkspaces.join(owner, id, bob);
    return new Team(id, owner, alice, bob);
  }

  private static long workspace(TestBrowser owner) {
    return owner.post("/api/workspaces", Map.of("name", "開発")).json().get("id").asLong();
  }

  private static Response open(TestBrowser browser, long workspace, long partner) {
    return browser.post("/api/workspaces/" + workspace + "/dms", Map.of("userId", partner));
  }

  private static long opened(TestBrowser browser, long workspace, TestBrowser partner) {
    Response response = open(browser, workspace, userId(partner));
    assertThat(response.status()).isEqualTo(200);
    return response.json().get("conversationId").asLong();
  }

  private static Response post(TestBrowser browser, long conversation, UUID id, String body) {
    return browser.post(
        "/api/conversations/" + conversation + "/posts",
        Map.of("clientPostId", id.toString(), "body", body));
  }

  private static JsonNode posted(TestBrowser browser, long conversation, String body) {
    Response response = post(browser, conversation, UUID.randomUUID(), body);
    assertThat(response.status()).isEqualTo(201);
    return response.json().get("post");
  }

  private static List<String> bodies(TestBrowser browser, long conversation) {
    Response response = browser.get("/api/conversations/" + conversation + "/posts");
    assertThat(response.status()).isEqualTo(200);
    List<String> bodies = new ArrayList<>();
    response.json().get("posts").forEach(p -> bodies.add(p.get("body").asString()));
    return bodies;
  }

  private static JsonNode sidebar(TestBrowser browser, long workspace) {
    return browser.get("/api/workspaces/" + workspace + "/sidebar").json();
  }

  private static List<Long> listed(TestBrowser browser, long workspace) {
    List<Long> ids = new ArrayList<>();
    sidebar(browser, workspace).get("dms").forEach(d -> ids.add(d.get("conversationId").asLong()));
    return ids;
  }

  private static void assertCode(Response response, int status, String code) {
    assertThat(response.status()).isEqualTo(status);
    assertThat(response.json().get("code").asString()).isEqualTo(code);
  }

  private long count(String sql, Object... values) {
    return ((Number) db.fetchValue(sql, values)).longValue();
  }

  @Test
  void AC_F31_1_DMを開くと_相手の表示が返り_最初の投稿があるまでどちらの一覧にも出ない() {
    Team team = team();
    long bob = userId(team.bob());

    Response response = open(team.alice(), team.id(), bob);

    assertThat(response.status()).isEqualTo(200);
    JsonNode dm = response.json();
    long id = dm.get("conversationId").asLong();
    assertThat(dm.get("workspaceId").asLong()).isEqualTo(team.id());
    assertThat(dm.get("partnerId").asLong()).isEqualTo(bob);
    assertThat(dm.get("partnerLeft").asBoolean()).isFalse();
    assertThat(dm.get("users").get(String.valueOf(bob)).get("displayName").asString())
        .isEqualTo(team.bob().get("/api/me").json().get("displayName").asString());
    assertThat(team.alice().get("/api/dms/" + id).json()).isEqualTo(dm);
    assertThat(listed(team.alice(), team.id())).isEmpty();
    assertThat(listed(team.bob(), team.id())).isEmpty();

    JsonNode post = posted(team.alice(), id, "はじめまして");

    assertThat(bodies(team.bob(), id)).containsExactly("はじめまして");
    JsonNode sidebar = sidebar(team.bob(), team.id());
    JsonNode item = sidebar.get("dms").get(0);
    long alice = userId(team.alice());
    assertThat(item.get("conversationId").asLong()).isEqualTo(id);
    assertThat(item.get("partnerId").asLong()).isEqualTo(alice);
    assertThat(item.get("lastSeq").asLong()).isEqualTo(post.get("seq").asLong());
    assertThat(item.get("lastPostAt").asString()).endsWith("Z");
    assertThat(sidebar.get("users").has(String.valueOf(alice))).isTrue();
    assertThat(listed(team.alice(), team.id())).containsExactly(id);
    assertThat(listed(team.owner(), team.id())).isEmpty();
  }

  @Test
  void DMの一覧は_最後の投稿が新しい順で_その投稿を消しても変わらない() {
    Team team = team();
    long withBob = opened(team.alice(), team.id(), team.bob());
    long withOwner = opened(team.alice(), team.id(), team.owner());
    posted(team.alice(), withBob, "1");
    posted(team.alice(), withOwner, "2");
    assertThat(listed(team.alice(), team.id())).containsExactly(withOwner, withBob);

    JsonNode last = posted(team.bob(), withBob, "3");
    assertThat(listed(team.alice(), team.id())).containsExactly(withBob, withOwner);
    assertThat(team.bob().delete("/api/posts/" + last.get("id").asLong()).status()).isEqualTo(200);

    assertThat(listed(team.alice(), team.id())).containsExactly(withBob, withOwner);
  }

  @Test
  void AC_F31_2_2人が同時に何度始めても_1つにまとまる() {
    Team team = team();
    long alice = userId(team.alice());
    long bob = userId(team.bob());

    List<CompletableFuture<Response>> opening =
        IntStream.range(0, 8)
            .mapToObj(i ->
                CompletableFuture.supplyAsync(() ->
                    i % 2 == 0
                        ? open(team.alice(), team.id(), bob)
                        : open(team.bob(), team.id(), alice)))
            .toList();

    List<Response> responses = opening.stream().map(CompletableFuture::join).toList();
    assertThat(responses).allMatch(r -> r.status() == 200);
    assertThat(responses.stream().map(r -> r.json().get("conversationId").asLong()).distinct())
        .hasSize(1);
    // 負けたほうの、作りかけの会話も残らない
    assertThat(
            count(
                "SELECT count(*) FROM conversations WHERE workspace_id = ? AND kind = 'dm'",
                team.id()))
        .isEqualTo(1);
    assertThat(
            count(
                "SELECT count(*) FROM conversation_members m JOIN dms d USING (conversation_id)"
                    + " WHERE d.workspace_id = ?",
                team.id()))
        .isEqualTo(2);
  }

  @Test
  void AC_F31_3_2人のほかは_オーナーでも404で_投稿も読めない() {
    Team team = team();
    long id = opened(team.alice(), team.id(), team.bob());
    posted(team.alice(), id, "2人だけの話");

    for (TestBrowser other : List.of(team.owner(), signedUp())) {
      assertCode(other.get("/api/dms/" + id), 404, "NOT_FOUND");
      assertCode(other.get("/api/conversations/" + id + "/posts"), 404, "NOT_FOUND");
      assertCode(post(other, id, UUID.randomUUID(), "割り込み"), 404, "NOT_FOUND");
    }
    assertCode(team.alice().get("/api/dms/" + Long.MAX_VALUE), 404, "NOT_FOUND");
    // チャンネルを DM として開けない
    long general =
        sidebar(team.alice(), team.id()).get("channels").get(0).get("conversationId").asLong();
    assertCode(team.alice().get("/api/dms/" + general), 404, "NOT_FOUND");
    // DM をチャンネルの操作の対象にできない
    assertCode(team.owner().post("/api/channels/" + id + "/join"), 404, "NOT_FOUND");
    assertCode(team.owner().delete("/api/channels/" + id), 404, "NOT_FOUND");
    assertCode(team.alice().delete("/api/channels/" + id + "/members/me"), 404, "NOT_FOUND");
  }

  @Test
  void 自分とは始められず_メンバーでない人どうしでも始められない() {
    Team team = team();
    TestBrowser stranger = signedUp();
    long alice = userId(team.alice());

    assertCode(open(team.alice(), team.id(), alice), 403, "FORBIDDEN");
    assertCode(open(team.alice(), team.id(), userId(stranger)), 404, "NOT_FOUND");
    assertCode(open(team.alice(), team.id(), Long.MAX_VALUE), 404, "NOT_FOUND");
    assertCode(open(stranger, team.id(), alice), 404, "NOT_FOUND");
    assertCode(
        team.alice().post("/api/workspaces/" + team.id() + "/dms", Map.of()),
        400,
        "VALIDATION_ERROR");
    assertCode(open(new TestBrowser(port), team.id(), alice), 401, "UNAUTHENTICATED");
    assertCode(new TestBrowser(port).get("/api/dms/1"), 401, "UNAUTHENTICATED");
    assertThat(count("SELECT count(*) FROM dms WHERE workspace_id = ?", team.id())).isZero();
  }

  @Test
  void AC_F31_4_相手がキックされると_読めるが送れず_送り直しは先の投稿を返し_戻ると続きから送れる() {
    Team team = team();
    long id = opened(team.alice(), team.id(), team.bob());
    UUID sent = UUID.randomUUID();
    assertThat(post(team.alice(), id, sent, "前の投稿").status()).isEqualTo(201);
    long bob = userId(team.bob());
    assertThat(team.owner().delete("/api/workspaces/" + team.id() + "/members/" + bob).status())
        .isEqualTo(204);

    assertThat(bodies(team.alice(), id)).containsExactly("前の投稿");
    assertThat(team.alice().get("/api/dms/" + id).json().get("partnerLeft").asBoolean()).isTrue();
    assertThat(listed(team.alice(), team.id())).containsExactly(id);
    assertCode(post(team.alice(), id, UUID.randomUUID(), "届かない"), 409, "DM_PARTNER_LEFT");
    assertThat(post(team.alice(), id, sent, "前の投稿").status()).isEqualTo(200);
    assertThat(count("SELECT last_seq FROM conversations WHERE id = ?", id)).isEqualTo(1);
    assertCode(open(team.alice(), team.id(), bob), 404, "NOT_FOUND");
    // キックされた人からは見えない
    assertCode(team.bob().get("/api/dms/" + id), 404, "NOT_FOUND");
    assertCode(post(team.bob(), id, UUID.randomUUID(), "届かない"), 404, "NOT_FOUND");

    TestWorkspaces.join(team.owner(), team.id(), team.bob());

    // F-12：前に参加していた人が戻ると、以前の DM はまた見られる
    assertThat(bodies(team.bob(), id)).containsExactly("前の投稿");
    assertThat(opened(team.alice(), team.id(), team.bob())).isEqualTo(id);
    posted(team.alice(), id, "おかえり");
  }

  @Test
  void AC_F31_4_相手が退出すると_読めるが送れない() {
    Team team = team();
    long id = opened(team.alice(), team.id(), team.bob());
    posted(team.bob(), id, "またね");
    assertThat(team.bob().delete("/api/workspaces/" + team.id() + "/members/me").status())
        .isEqualTo(204);

    assertThat(bodies(team.alice(), id)).containsExactly("またね");
    assertThat(team.alice().get("/api/dms/" + id).json().get("partnerLeft").asBoolean()).isTrue();
    assertCode(post(team.alice(), id, UUID.randomUUID(), "届かない"), 409, "DM_PARTNER_LEFT");
  }

  @Test
  void AC_F31_4_相手が退会すると_退会したユーザーと出て_読めるが送れない() {
    Team team = team();
    long id = opened(team.alice(), team.id(), team.bob());
    posted(team.bob(), id, "さようなら");
    long bob = userId(team.bob());
    assertThat(team.bob().post("/api/me/withdrawal", Map.of("password", PASSWORD)).status())
        .isEqualTo(204);

    JsonNode dm = team.alice().get("/api/dms/" + id).json();

    assertThat(dm.get("partnerLeft").asBoolean()).isTrue();
    JsonNode partner = dm.get("users").get(String.valueOf(bob));
    assertThat(partner.get("displayName").asString()).isEqualTo("退会したユーザー");
    assertThat(bodies(team.alice(), id)).containsExactly("さようなら");
    assertCode(post(team.alice(), id, UUID.randomUUID(), "届かない"), 409, "DM_PARTNER_LEFT");
  }

  @Test
  void AC_F31_5_同じ2人でも_ワークスペースが違えば別のDMになる() {
    Team team = team();
    long other = workspace(team.alice());
    TestWorkspaces.join(team.alice(), other, team.bob());

    long first = opened(team.alice(), team.id(), team.bob());
    long second = opened(team.bob(), other, team.alice());
    posted(team.alice(), first, "1つ目");

    assertThat(second).isNotEqualTo(first);
    assertThat(bodies(team.bob(), second)).isEmpty();
    assertThat(listed(team.bob(), team.id())).containsExactly(first);
    assertThat(listed(team.bob(), other)).isEmpty();
  }

  @Test
  void ワークスペースを消すと_DMも投稿も消える() {
    Team team = team();
    long id = opened(team.alice(), team.id(), team.bob());
    posted(team.alice(), id, "消える");

    assertThat(
            team.owner()
                .post("/api/workspaces/" + team.id() + "/deletion", Map.of("name", "開発"))
                .status())
        .isEqualTo(204);

    assertThat(count("SELECT count(*) FROM dms WHERE conversation_id = ?", id)).isZero();
    assertThat(count("SELECT count(*) FROM posts WHERE conversation_id = ?", id)).isZero();
  }

  @Test
  void 退会と同時にDMを始めても_互いに待ち合わず_退会が先なら404() throws Exception {
    // 退会と同じ順（人の行 → メンバーの行）で押さえる接続を、別のスレッドで開いておく
    Team team = team();
    long bob = userId(team.bob());
    CountDownLatch locked = new CountDownLatch(1);
    CountDownLatch release = new CountDownLatch(1);
    CompletableFuture<Void> withdrawing =
        CompletableFuture.runAsync(() ->
            db.transaction(configuration -> {
              DSLContext tx = configuration.dsl();
              tx.execute("SELECT 1 FROM users WHERE id = ? FOR UPDATE", bob);
              locked.countDown();
              release.await();
              tx.execute("DELETE FROM workspace_members WHERE user_id = ?", bob);
            }));
    assertThat(locked.await(10, TimeUnit.SECONDS)).isTrue();

    CompletableFuture<Response> opening =
        CompletableFuture.supplyAsync(() -> open(team.alice(), team.id(), bob));
    try {
      await()
          .atMost(Duration.ofSeconds(10))
          .until(() ->
              count("SELECT count(*) FROM pg_stat_activity WHERE wait_event_type = 'Lock'") > 0);
    } finally {
      release.countDown();
    }

    withdrawing.get(10, TimeUnit.SECONDS);
    assertCode(opening.get(10, TimeUnit.SECONDS), 404, "NOT_FOUND");
  }
}
