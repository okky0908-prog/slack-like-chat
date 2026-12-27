package com.okimoto.chat.post;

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
import java.util.function.Consumer;
import java.util.function.Supplier;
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

/** 投稿の編集・削除（docs/api.md 2.4、docs/features.md F-32・F-41、docs/database.md 5章・6章） */
@Import(TestcontainersConfiguration.class)
@SpringBootTest(webEnvironment = WebEnvironment.RANDOM_PORT)
@ActiveProfiles("test")
class PostChangeApiTest {

  private static final AtomicLong NAMES = new AtomicLong();

  @LocalServerPort private int port;
  @Autowired private DSLContext db;

  private TestBrowser signedUp() {
    TestBrowser browser = new TestBrowser(port);
    String username = "c" + Long.toString(System.nanoTime(), 36) + NAMES.incrementAndGet();
    assertThat(
            browser
                .post("/api/auth/signup", Map.of("username", username, "password", "correct horse"))
                .status())
        .isEqualTo(201);
    return browser;
  }

  private static long userId(TestBrowser browser) {
    return browser.get("/api/me").json().get("id").asLong();
  }

  /** オーナーとメンバーのワークスペース。2人とも #general に参加している */
  private record Team(long workspace, long general, TestBrowser owner, TestBrowser member) {}

  private Team team() {
    TestBrowser owner = signedUp();
    TestBrowser member = signedUp();
    JsonNode created = owner.post("/api/workspaces", Map.of("name", "開発")).json();
    long workspace = created.get("id").asLong();
    TestWorkspaces.join(owner, workspace, member);
    return new Team(workspace, created.get("generalChannelId").asLong(), owner, member);
  }

  /** 投稿して、その ID を返す */
  private static long posted(TestBrowser browser, long conversation, String body) {
    Response response =
        browser.post(
            "/api/conversations/" + conversation + "/posts",
            Map.of("clientPostId", UUID.randomUUID().toString(), "body", body));
    assertThat(response.status()).isEqualTo(201);
    return response.json().get("post").get("id").asLong();
  }

  private static Response edit(TestBrowser browser, long post, String body) {
    return browser.patch("/api/posts/" + post, Map.of("body", body));
  }

  private static Response delete(TestBrowser browser, long post) {
    return browser.delete("/api/posts/" + post);
  }

  private static JsonNode list(TestBrowser browser, long conversation) {
    Response response = browser.get("/api/conversations/" + conversation + "/posts");
    assertThat(response.status()).isEqualTo(200);
    return response.json();
  }

  private static List<String> bodies(TestBrowser browser, long conversation) {
    List<String> bodies = new ArrayList<>();
    list(browser, conversation).get("posts").forEach(p -> bodies.add(p.get("body").asString()));
    return bodies;
  }

  private long lastSeq(long conversation) {
    return ((Number) db.fetchValue("SELECT last_seq FROM conversations WHERE id = ?", conversation))
        .longValue();
  }

  private static void assertCode(Response response, int status, String code) {
    assertThat(response.status()).isEqualTo(status);
    assertThat(response.json().get("code").asString()).isEqualTo(code);
  }

  /** 編集も削除も断られ、投稿も番号も変わらない */
  private void assertRefused(
      TestBrowser browser, long conversation, long post, int status, String code) {
    long before = lastSeq(conversation);
    assertCode(edit(browser, post, "書き換え"), status, code);
    assertCode(delete(browser, post), status, code);
    assertThat(lastSeq(conversation)).isEqualTo(before);
    assertThat(db.fetchValue("SELECT change_seq = seq FROM posts WHERE id = ?", post))
        .isEqualTo(true);
  }

  private static JsonNode changes(TestBrowser browser, long conversation, long since) {
    Response response =
        browser.get("/api/conversations/" + conversation + "/changes?since=" + since);
    assertThat(response.status()).isEqualTo(200);
    return response.json();
  }

  @Test
  void AC_F40_1_その番号より後の投稿と編集と削除が_変わった順に_1件ずつ返る() {
    Team team = team();
    long untouched = posted(team.owner(), team.general(), "そのまま");
    long edited = posted(team.owner(), team.general(), "編集前");
    long deleted = posted(team.owner(), team.general(), "消す");
    long since = lastSeq(team.general());
    long added = posted(team.owner(), team.general(), "増えた");
    edit(team.owner(), edited, "1回目");
    delete(team.owner(), deleted);
    edit(team.owner(), edited, "2回目");

    JsonNode changes = changes(team.member(), team.general(), since);

    List<Long> ids = new ArrayList<>();
    changes.get("posts").forEach(p -> ids.add(p.get("id").asLong()));
    assertThat(ids).containsExactly(added, deleted, edited).doesNotContain(untouched);
    // 消えた投稿は、本文を渡さない
    assertThat(changes.get("posts").get(1).get("body").isNull()).isTrue();
    assertThat(changes.get("posts").get(1).get("deletedAt").isNull()).isFalse();
    assertThat(changes.get("posts").get(2).get("body").asString()).isEqualTo("2回目");
    assertThat(changes.get("users").has(String.valueOf(userId(team.owner())))).isTrue();
    assertThat(changes.get("lastSeq").asLong()).isEqualTo(lastSeq(team.general()));
    assertThat(changes.get("tooMany").asBoolean()).isFalse();

    JsonNode none = changes(team.member(), team.general(), lastSeq(team.general()));
    assertThat(none.get("posts").isEmpty()).isTrue();
    assertThat(none.get("lastSeq").asLong()).isEqualTo(lastSeq(team.general()));
  }

  @Test
  void AC_F40_3_切れている間に外された人_キックされた人には_その間の投稿を渡さない() {
    Team team = team();
    long secret =
        team.owner()
            .post(
                "/api/workspaces/" + team.workspace() + "/channels",
                Map.of("name", "secret", "isPrivate", true))
            .json()
            .get("conversationId")
            .asLong();
    long member = userId(team.member());
    team.owner().post("/api/channels/" + secret + "/members", Map.of("userIds", List.of(member)));
    assertThat(changes(team.member(), secret, 0).get("posts").isEmpty()).isTrue();

    assertThat(team.owner().delete("/api/channels/" + secret + "/members/" + member).status())
        .isEqualTo(204);
    posted(team.owner(), secret, "外したあとの話");
    assertCode(
        team.member().get("/api/conversations/" + secret + "/changes?since=0"), 404, "NOT_FOUND");

    assertThat(
            team.owner()
                .delete("/api/workspaces/" + team.workspace() + "/members/" + member)
                .status())
        .isEqualTo(204);
    posted(team.owner(), team.general(), "キックしたあとの話");
    assertCode(
        team.member().get("/api/conversations/" + team.general() + "/changes?since=0"),
        404,
        "NOT_FOUND");
  }

  @Test
  void AC_F32_1_編集すると_本文と編集した日時と変更番号が変わり_並び順は変わらない() {
    Team team = team();
    long post = posted(team.member(), team.general(), "はじめ");
    posted(team.owner(), team.general(), "次の投稿");
    Object lastPostAt =
        db.fetchValue("SELECT last_post_at FROM conversations WHERE id = ?", team.general());

    Response response = edit(team.member(), post, " **直した** ");

    assertThat(response.status()).isEqualTo(200);
    JsonNode edited = response.json().get("post");
    assertThat(edited.get("body").asString()).isEqualTo(" **直した** ");
    assertThat(edited.get("seq").asLong()).isEqualTo(1);
    assertThat(edited.get("changeSeq").asLong()).isEqualTo(3);
    assertThat(edited.get("editedAt").asString()).endsWith("Z");
    assertThat(edited.get("deletedAt").isNull()).isTrue();
    assertThat(response.json().get("users").has(String.valueOf(userId(team.member())))).isTrue();
    JsonNode list = list(team.owner(), team.general());
    assertThat(list.get("posts").get(0)).isEqualTo(edited);
    assertThat(list.get("lastSeq").asLong()).isEqualTo(3);
    assertThat(db.fetchValue("SELECT last_post_at FROM conversations WHERE id = ?", team.general()))
        .isEqualTo(lastPostAt);
  }

  @Test
  void AC_F32_1_投稿の決まりの外には変えられない() {
    Team team = team();
    long post = posted(team.member(), team.general(), "はじめ");

    assertThat(edit(team.member(), post, "😀".repeat(4000)).status()).isEqualTo(200);
    assertCode(edit(team.member(), post, "あ".repeat(4001)), 400, "VALIDATION_ERROR");
    assertCode(edit(team.member(), post, " \n　"), 400, "VALIDATION_ERROR");
    assertCode(team.member().patch("/api/posts/" + post, Map.of()), 400, "VALIDATION_ERROR");

    assertThat(bodies(team.member(), team.general())).containsExactly("😀".repeat(4000));
    assertThat(lastSeq(team.general())).isEqualTo(2);
  }

  @Test
  void 本文が同じ編集は_何も変えずに200で_番号も進まない() {
    Team team = team();
    long post = posted(team.member(), team.general(), "はじめ");

    Response response = edit(team.member(), post, "はじめ");

    assertThat(response.status()).isEqualTo(200);
    assertThat(response.json().get("post").get("editedAt").isNull()).isTrue();
    assertThat(lastSeq(team.general())).isEqualTo(1);
  }

  @Test
  void AC_F32_2_削除すると_一覧から消え_本文は応答にもDBにも残らない() {
    Team team = team();
    long post = posted(team.member(), team.general(), "消す投稿");
    posted(team.owner(), team.general(), "残る投稿");

    Response response = delete(team.member(), post);

    assertThat(response.status()).isEqualTo(200);
    JsonNode deleted = response.json().get("post");
    assertThat(deleted.get("body").isNull()).isTrue();
    assertThat(deleted.get("deletedAt").asString()).endsWith("Z");
    assertThat(deleted.get("changeSeq").asLong()).isEqualTo(3);
    assertThat(bodies(team.owner(), team.general())).containsExactly("残る投稿");
    assertThat(db.fetchValue("SELECT body FROM posts WHERE id = ?", post)).isNull();
  }

  @Test
  void AC_F32_3_返信のある投稿を消すと_本文のない形で一覧に残る() {
    // 返信の API は段階3 で作る。ここでは返信の数を直接変える
    Team team = team();
    long post = posted(team.member(), team.general(), "元の投稿");
    db.execute("UPDATE posts SET reply_count = 1 WHERE id = ?", post);

    assertThat(delete(team.member(), post).status()).isEqualTo(200);

    JsonNode posts = list(team.owner(), team.general()).get("posts");
    assertThat(posts.size()).isEqualTo(1);
    assertThat(posts.get(0).get("body").isNull()).isTrue();
    assertThat(posts.toString()).doesNotContain("元の投稿");
  }

  @Test
  void AC_F32_4_AC_F41_2_他人の投稿は_メンバーは編集も削除もできず_オーナーも編集はできない() {
    Team team = team();
    long byOwner = posted(team.owner(), team.general(), "オーナーの投稿");
    long byMember = posted(team.member(), team.general(), "メンバーの投稿");

    assertRefused(team.member(), team.general(), byOwner, 403, "FORBIDDEN");
    assertCode(edit(team.owner(), byMember, "書き換え"), 403, "FORBIDDEN");

    assertThat(bodies(team.owner(), team.general())).containsExactly("オーナーの投稿", "メンバーの投稿");
  }

  @Test
  void AC_F41_1_オーナーは_参加しているチャンネルの他人の投稿を消せる() {
    Team team = team();
    long post = posted(team.member(), team.general(), "不適切な投稿");

    assertThat(delete(team.owner(), post).status()).isEqualTo(200);

    assertThat(bodies(team.member(), team.general())).isEmpty();
  }

  @Test
  void AC_F41_2_AC_C_2_オーナーでも_参加していないチャンネルの投稿は404() {
    Team team = team();
    String channels = "/api/workspaces/" + team.workspace() + "/channels";
    for (boolean isPrivate : List.of(false, true)) {
      long channel =
          team.owner()
              .post(channels, Map.of("name", "dev-" + isPrivate, "isPrivate", isPrivate))
              .json()
              .get("conversationId")
              .asLong();
      team.owner()
          .post(
              "/api/channels/" + channel + "/members",
              Map.of("userIds", List.of(userId(team.member()))));
      team.member().post("/api/channels/" + channel + "/join");
      long post = posted(team.member(), channel, "見えない投稿");
      assertThat(team.owner().delete("/api/channels/" + channel + "/members/me").status())
          .isEqualTo(204);

      assertRefused(team.owner(), channel, post, 404, "NOT_FOUND");
      assertRefused(signedUp(), channel, post, 404, "NOT_FOUND");
    }
    assertCode(edit(team.owner(), Long.MAX_VALUE, "ない投稿"), 404, "NOT_FOUND");
    assertCode(delete(team.owner(), Long.MAX_VALUE), 404, "NOT_FOUND");
  }

  @Test
  void AC_F41_2_DMの相手の投稿は_オーナーでも削除できず_自分の投稿は編集も削除もできる() {
    Team team = team();
    long dm = TestWorkspaces.openDm(team.member(), team.workspace(), team.owner());
    long post = posted(team.member(), dm, "DM の投稿");

    assertRefused(team.owner(), dm, post, 403, "FORBIDDEN");
    assertThat(edit(team.member(), post, "直した").status()).isEqualTo(200);
    assertThat(delete(team.member(), post).status()).isEqualTo(200);
  }

  @Test
  void AC_F32_4_書いた人も_チャンネルから出たあとは404() {
    Team team = team();
    long dev =
        team.owner()
            .post("/api/workspaces/" + team.workspace() + "/channels", Map.of("name", "dev"))
            .json()
            .get("conversationId")
            .asLong();
    assertThat(team.member().post("/api/channels/" + dev + "/join").status()).isEqualTo(204);
    long post = posted(team.member(), dev, "出る前の投稿");
    assertThat(team.member().delete("/api/channels/" + dev + "/members/me").status())
        .isEqualTo(204);

    assertRefused(team.member(), dev, post, 404, "NOT_FOUND");
  }

  @Test
  void AC_F32_5_消えた投稿の編集と削除は404で_番号も進まない() {
    Team team = team();
    long post = posted(team.member(), team.general(), "消す投稿");
    delete(team.member(), post);

    assertCode(edit(team.member(), post, "書き換え"), 404, "NOT_FOUND");
    assertCode(delete(team.member(), post), 404, "NOT_FOUND");
    assertCode(delete(team.owner(), post), 404, "NOT_FOUND");
    // 他人の消えた投稿を編集しても、403 で「まだある」と思わせない
    assertCode(edit(team.owner(), post, "書き換え"), 404, "NOT_FOUND");
    assertThat(lastSeq(team.general())).isEqualTo(2);
  }

  @Test
  void AC_F32_2_同時に何度削除しても_1回だけ成功し_番号も1つだけ進む() {
    Team team = team();
    long post = posted(team.member(), team.general(), "消す投稿");

    List<CompletableFuture<Response>> deleting =
        IntStream.range(0, 8)
            .mapToObj(i ->
                CompletableFuture.supplyAsync(
                    () -> delete(i % 2 == 0 ? team.owner() : team.member(), post)))
            .toList();

    assertThat(deleting.stream().map(f -> f.join().status()).sorted().toList())
        .containsExactly(200, 404, 404, 404, 404, 404, 404, 404);
    assertThat(lastSeq(team.general())).isEqualTo(2);
  }

  /** {@code first} を確定させないまま {@code second} を始め、ロックで待たせてから、{@code first} を確定させる */
  private Response whileHolding(Consumer<DSLContext> first, Supplier<Response> second)
      throws Exception {
    CountDownLatch locked = new CountDownLatch(1);
    CountDownLatch release = new CountDownLatch(1);
    CompletableFuture<Void> holding =
        CompletableFuture.runAsync(() ->
            db.transaction(configuration -> {
              first.accept(configuration.dsl());
              locked.countDown();
              release.await();
            }));
    assertThat(locked.await(10, TimeUnit.SECONDS)).isTrue();
    CompletableFuture<Response> waiting = CompletableFuture.supplyAsync(second);
    try {
      await()
          .atMost(Duration.ofSeconds(10))
          .until(() ->
              ((Number)
                          db.fetchValue(
                              "SELECT count(*) FROM pg_stat_activity WHERE wait_event_type = 'Lock'"))
                      .longValue()
                  > 0);
    } finally {
      release.countDown();
    }
    holding.get(10, TimeUnit.SECONDS);
    return waiting.get(10, TimeUnit.SECONDS);
  }

  @Test
  void AC_F32_5_削除と同時の編集は_削除が先なら404で_本文が戻らない() throws Exception {
    Team team = team();
    long post = posted(team.member(), team.general(), "消す投稿");

    Response response =
        whileHolding(
            tx -> {
              tx.execute(
                  "UPDATE conversations SET last_seq = last_seq + 1 WHERE id = ?", team.general());
              tx.execute(
                  "UPDATE posts SET body = NULL, deleted_at = now(), change_seq = 2 WHERE id = ?",
                  post);
            },
            () -> edit(team.member(), post, "戻ってしまう"));

    assertCode(response, 404, "NOT_FOUND");
    assertThat(lastSeq(team.general())).isEqualTo(2);
    assertThat(db.fetchValue("SELECT body FROM posts WHERE id = ?", post)).isNull();
  }

  @Test
  void AC_F32_4_チャンネルから外されるのと同時の編集は_外すほうが先なら404() throws Exception {
    Team team = team();
    long member = userId(team.member());
    long post = posted(team.member(), team.general(), "はじめ");

    Response response =
        whileHolding(
            tx -> {
              tx.execute("SELECT 1 FROM conversations WHERE id = ? FOR UPDATE", team.general());
              tx.execute(
                  "DELETE FROM conversation_members WHERE conversation_id = ? AND user_id = ?",
                  team.general(),
                  member);
            },
            () -> edit(team.member(), post, "間に合わない"));

    assertCode(response, 404, "NOT_FOUND");
    assertThat(bodies(team.owner(), team.general())).containsExactly("はじめ");
    assertThat(lastSeq(team.general())).isEqualTo(1);
  }

  @Test
  void AC_F41_2_譲渡と同時の他人の投稿の削除は_譲渡が先なら403() throws Exception {
    Team team = team();
    long member = userId(team.member());
    long post = posted(team.member(), team.general(), "残る投稿");

    Response response =
        whileHolding(
            tx ->
                tx.execute(
                    "UPDATE workspaces SET owner_id = ? WHERE id = ?", member, team.workspace()),
            () -> delete(team.owner(), post));

    assertCode(response, 403, "FORBIDDEN");
    assertThat(bodies(team.member(), team.general())).containsExactly("残る投稿");
  }

  @Test
  void AC_C_1_ログインしていなければ401() {
    Team team = team();
    long post = posted(team.member(), team.general(), "はじめ");
    TestBrowser anonymous = new TestBrowser(port);

    assertCode(edit(anonymous, post, "a"), 401, "UNAUTHENTICATED");
    assertCode(delete(anonymous, post), 401, "UNAUTHENTICATED");
  }
}
