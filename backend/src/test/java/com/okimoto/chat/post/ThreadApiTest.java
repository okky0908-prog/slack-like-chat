package com.okimoto.chat.post;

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

/** スレッド（docs/api.md 2.4、docs/features.md F-33、docs/database.md 5章・6章） */
@Import(TestcontainersConfiguration.class)
@SpringBootTest(webEnvironment = WebEnvironment.RANDOM_PORT)
@ActiveProfiles("test")
class ThreadApiTest {

  private static final AtomicLong NAMES = new AtomicLong();

  @LocalServerPort private int port;
  @Autowired private DSLContext db;

  private TestBrowser signedUp() {
    TestBrowser browser = new TestBrowser(port);
    String username = "t" + Long.toString(System.nanoTime(), 36) + NAMES.incrementAndGet();
    assertThat(
            browser
                .post("/api/auth/signup", Map.of("username", username, "password", "correct horse"))
                .status())
        .isEqualTo(201);
    return browser;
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

  private static long channel(Team team, String name) {
    return team.owner()
        .post("/api/workspaces/" + team.workspace() + "/channels", Map.of("name", name))
        .json()
        .get("conversationId")
        .asLong();
  }

  private static Response send(
      TestBrowser browser, long conversation, Long parent, String body, UUID clientPostId) {
    Map<String, Object> sent = new HashMap<>();
    sent.put("clientPostId", clientPostId.toString());
    sent.put("body", body);
    sent.put("parentId", parent);
    return browser.post("/api/conversations/" + conversation + "/posts", sent);
  }

  private static JsonNode posted(TestBrowser browser, long conversation, Long parent, String body) {
    Response response = send(browser, conversation, parent, body, UUID.randomUUID());
    assertThat(response.status()).isEqualTo(201);
    return response.json();
  }

  private static long id(JsonNode posted) {
    return posted.get("post").get("id").asLong();
  }

  private static Response replies(TestBrowser browser, long root, String query) {
    return browser.get("/api/posts/" + root + "/replies" + query);
  }

  private static JsonNode thread(TestBrowser browser, long root) {
    Response response = replies(browser, root, "");
    assertThat(response.status()).isEqualTo(200);
    return response.json();
  }

  private static JsonNode main(TestBrowser browser, long conversation) {
    return browser.get("/api/conversations/" + conversation + "/posts").json().get("posts");
  }

  private static List<String> bodies(JsonNode posts) {
    List<String> bodies = new ArrayList<>();
    posts.forEach(p -> bodies.add(p.get("body").isNull() ? null : p.get("body").asString()));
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

  @Test
  void AC_F33_1_返信すると_スレッドに入り_元の投稿の返信の数と最後の時刻が_同じ番号で変わる() {
    Team team = team();
    long root = id(posted(team.owner(), team.general(), null, "案を出しました"));
    posted(team.member(), team.general(), root, "1つ目");

    JsonNode created = posted(team.member(), team.general(), root, "2つ目");

    JsonNode reply = created.get("post");
    assertThat(reply.get("parentId").asLong()).isEqualTo(root);
    assertThat(reply.get("seq").asLong()).isEqualTo(3);
    JsonNode changedRoot = created.get("root");
    assertThat(changedRoot.get("id").asLong()).isEqualTo(root);
    assertThat(changedRoot.get("seq").asLong()).isEqualTo(1);
    assertThat(changedRoot.get("changeSeq").asLong()).isEqualTo(3);
    assertThat(changedRoot.get("replyCount").asInt()).isEqualTo(2);
    assertThat(changedRoot.get("lastReplyAt")).isEqualTo(reply.get("createdAt"));
    // 元の投稿を書いた人も、表示できる
    assertThat(created.get("users").has(changedRoot.get("authorId").asString())).isTrue();

    JsonNode thread = thread(team.owner(), root);
    assertThat(thread.get("root")).isEqualTo(changedRoot);
    assertThat(bodies(thread.get("posts"))).containsExactly("1つ目", "2つ目");
    assertThat(thread.get("lastSeq").asLong()).isEqualTo(3);
    assertThat(thread.get("hasBefore").asBoolean()).isFalse();
    assertThat(thread.get("hasAfter").asBoolean()).isFalse();
    assertThat(thread.get("users").size()).isEqualTo(2);
  }

  @Test
  void AC_F33_2_返信は本体の一覧に出ず_DMの並び順に使う時刻も変えない() {
    Team team = team();
    JsonNode created = posted(team.owner(), team.general(), null, "元の投稿");
    assertThat(created.get("root").isNull()).isTrue();
    Object lastPostAt =
        db.fetchValue("SELECT last_post_at FROM conversations WHERE id = ?", team.general());

    posted(team.member(), team.general(), id(created), "返信");

    JsonNode posts = main(team.member(), team.general());
    assertThat(bodies(posts)).containsExactly("元の投稿");
    assertThat(posts.get(0).get("replyCount").asInt()).isEqualTo(1);
    assertThat(db.fetchValue("SELECT last_post_at FROM conversations WHERE id = ?", team.general()))
        .isEqualTo(lastPostAt);
  }

  @Test
  void AC_F33_3_返信も編集と削除ができ_消すと返信の数が減り_最後の時刻は残りの返信のものになる() {
    Team team = team();
    long root = id(posted(team.owner(), team.general(), null, "元の投稿"));
    JsonNode first = posted(team.member(), team.general(), root, "1つ目");
    long second = id(posted(team.member(), team.general(), root, "2つ目"));

    Response edited = team.member().patch("/api/posts/" + second, Map.of("body", "直した"));
    assertThat(edited.status()).isEqualTo(200);
    assertThat(edited.json().get("post").get("parentId").asLong()).isEqualTo(root);
    assertThat(bodies(thread(team.owner(), root).get("posts"))).containsExactly("1つ目", "直した");
    assertThat(team.member().patch("/api/posts/" + root, Map.of("body", "書き換え")).status())
        .isEqualTo(403);

    // オーナーは、他人の返信も消せる（F-41）
    Response deleted = team.owner().delete("/api/posts/" + second);

    assertThat(deleted.status()).isEqualTo(200);
    JsonNode changedRoot = deleted.json().get("root");
    assertThat(changedRoot.get("id").asLong()).isEqualTo(root);
    assertThat(changedRoot.get("replyCount").asInt()).isEqualTo(1);
    assertThat(changedRoot.get("lastReplyAt")).isEqualTo(first.get("post").get("createdAt"));
    assertThat(changedRoot.get("changeSeq")).isEqualTo(deleted.json().get("post").get("changeSeq"));
    assertThat(bodies(thread(team.member(), root).get("posts"))).containsExactly("1つ目");

    JsonNode none = team.member().delete("/api/posts/" + id(first)).json().get("root");
    assertThat(none.get("replyCount").asInt()).isZero();
    assertThat(none.get("lastReplyAt").isNull()).isTrue();
    assertThat(thread(team.member(), root).get("posts").isEmpty()).isTrue();
  }

  @Test
  void AC_F32_3_元の投稿を消しても返信は読め_最後の返信が消えると_元の投稿もスレッドもなくなる() {
    Team team = team();
    long root = id(posted(team.member(), team.general(), null, "消す本文"));
    long reply = id(posted(team.owner(), team.general(), root, "残る返信"));

    assertThat(team.member().delete("/api/posts/" + root).status()).isEqualTo(200);

    JsonNode thread = thread(team.member(), root);
    assertThat(thread.get("root").get("body").isNull()).isTrue();
    assertThat(thread.toString()).doesNotContain("消す本文");
    assertThat(bodies(thread.get("posts"))).containsExactly("残る返信");
    assertThat(bodies(main(team.member(), team.general()))).containsExactly((String) null);

    assertThat(team.owner().delete("/api/posts/" + reply).status()).isEqualTo(200);

    assertThat(main(team.member(), team.general()).isEmpty()).isTrue();
    assertCode(replies(team.member(), root, ""), 404, "NOT_FOUND");
  }

  @Test
  void AC_F33_4_元の投稿が消えたスレッドには返信できず_先にできていた返信の送り直しは返る() {
    Team team = team();
    long root = id(posted(team.owner(), team.general(), null, "元の投稿"));
    UUID first = UUID.randomUUID();
    long reply = id(send(team.member(), team.general(), root, "返信", first).json());
    team.owner().delete("/api/posts/" + root);
    long before = lastSeq(team.general());

    assertCode(
        send(team.member(), team.general(), root, "遅れた返信", UUID.randomUUID()),
        409,
        "THREAD_ROOT_DELETED");
    Response again = send(team.member(), team.general(), root, "返信", first);

    assertThat(again.status()).isEqualTo(200);
    assertThat(id(again.json())).isEqualTo(reply);
    assertThat(again.json().get("root").get("replyCount").asInt()).isEqualTo(1);
    assertThat(lastSeq(team.general())).isEqualTo(before);
  }

  @Test
  void AC_F33_4_返信や_ほかの会話の投稿や_ない投稿には返信できず_番号も進まない() {
    Team team = team();
    long root = id(posted(team.owner(), team.general(), null, "元の投稿"));
    long reply = id(posted(team.owner(), team.general(), root, "返信"));
    long elsewhere = id(posted(team.owner(), channel(team, "dev"), null, "ほかの会話"));

    for (long parent : List.of(reply, elsewhere, Long.MAX_VALUE)) {
      assertCode(
          send(team.owner(), team.general(), parent, "返信", UUID.randomUUID()), 404, "NOT_FOUND");
    }
    assertCode(replies(team.owner(), reply, ""), 404, "NOT_FOUND");

    assertThat(lastSeq(team.general())).isEqualTo(2);
    assertThat(thread(team.owner(), root).get("posts").size()).isEqualTo(1);
  }

  @Test
  void 同じclientPostIdを_本体と返信や_別のスレッドで使うと409() {
    Team team = team();
    long root = id(posted(team.owner(), team.general(), null, "元の投稿"));
    long other = id(posted(team.owner(), team.general(), null, "別の投稿"));
    UUID used = UUID.randomUUID();
    assertThat(send(team.owner(), team.general(), root, "返信", used).status()).isEqualTo(201);

    assertCode(send(team.owner(), team.general(), null, "返信", used), 409, "CONFLICT");
    assertCode(send(team.owner(), team.general(), other, "返信", used), 409, "CONFLICT");
  }

  @Test
  void AC_F39_1_返信も新しい50件から_抜けも重複もなくさかのぼれる() {
    Team team = team();
    long root = id(posted(team.owner(), team.general(), null, "元の投稿"));
    List<String> expected = new ArrayList<>();
    for (int i = 1; i <= 51; i++) {
      posted(team.owner(), team.general(), root, i + "番");
      expected.add(i + "番");
      if (i == 25) {
        posted(team.owner(), team.general(), null, "本体の投稿");
      }
    }

    JsonNode latest = thread(team.member(), root);
    assertThat(latest.get("posts").size()).isEqualTo(50);
    assertThat(latest.get("hasBefore").asBoolean()).isTrue();
    long first = latest.get("posts").get(0).get("seq").asLong();
    JsonNode older = replies(team.member(), root, "?before=" + first).json();

    assertThat(older.get("hasBefore").asBoolean()).isFalse();
    assertThat(older.get("hasAfter").asBoolean()).isTrue();
    List<String> read = bodies(older.get("posts"));
    read.addAll(bodies(latest.get("posts")));
    assertThat(read).isEqualTo(expected);
    assertThat(replies(team.member(), root, "?before=1&after=1").status()).isEqualTo(400);
  }

  @Test
  void AC_F40_1_差分には_返信と_数の変わった元の投稿の両方が入る() {
    Team team = team();
    long root = id(posted(team.owner(), team.general(), null, "元の投稿"));
    long reply = id(posted(team.member(), team.general(), root, "返信"));

    JsonNode changes =
        team.owner().get("/api/conversations/" + team.general() + "/changes?since=1").json();

    List<Long> ids = new ArrayList<>();
    changes.get("posts").forEach(p -> ids.add(p.get("id").asLong()));
    assertThat(ids).containsExactlyInAnyOrder(root, reply);
    assertThat(changes.get("lastSeq").asLong()).isEqualTo(2);
  }

  @Test
  void AC_C_2_参加していない人の返信と返信の一覧は_ない投稿と同じ404() {
    Team team = team();
    long dev = channel(team, "dev");
    long root = id(posted(team.owner(), dev, null, "見えない投稿"));
    posted(team.owner(), dev, root, "見えない返信");

    for (TestBrowser outsider : List.of(team.member(), signedUp())) {
      assertCode(replies(outsider, root, ""), 404, "NOT_FOUND");
      assertCode(send(outsider, dev, root, "割り込み", UUID.randomUUID()), 404, "NOT_FOUND");
      // 参加している会話からも、見えない投稿があるかは分からない
      assertCode(replies(outsider, Long.MAX_VALUE, ""), 404, "NOT_FOUND");
    }
    assertThat(lastSeq(dev)).isEqualTo(2);
  }

  @Test
  void AC_C_1_ログインしていなければ_返信の一覧は401() {
    Team team = team();
    long root = id(posted(team.owner(), team.general(), null, "元の投稿"));

    assertCode(replies(new TestBrowser(port), root, ""), 401, "UNAUTHENTICATED");
  }

  @Test
  void AC_F31_4_DMでも返信でき_相手がいなくなると返信も断られる() {
    Team team = team();
    long dm = TestWorkspaces.openDm(team.owner(), team.workspace(), team.member());
    long root = id(posted(team.owner(), dm, null, "元の投稿"));
    posted(team.member(), dm, root, "返信");
    assertThat(team.member().delete("/api/workspaces/" + team.workspace() + "/members/me").status())
        .isEqualTo(204);

    assertCode(send(team.owner(), dm, root, "返信", UUID.randomUUID()), 409, "DM_PARTNER_LEFT");
    assertThat(bodies(thread(team.owner(), root).get("posts"))).containsExactly("返信");
  }

  @Test
  void AC_F33_1_同時に返信しても_返信の数はずれない() {
    Team team = team();
    long root = id(posted(team.owner(), team.general(), null, "元の投稿"));

    IntStream.range(0, 8)
        .mapToObj(i ->
            CompletableFuture.supplyAsync(() ->
                posted(i % 2 == 0 ? team.owner() : team.member(), team.general(), root, "返信" + i)))
        .toList()
        .forEach(CompletableFuture::join);

    JsonNode thread = thread(team.owner(), root);
    assertThat(thread.get("root").get("replyCount").asInt()).isEqualTo(8);
    assertThat(thread.get("root").get("lastReplyAt"))
        .isEqualTo(thread.get("posts").get(7).get("createdAt"));
    assertThat(thread.get("posts").size()).isEqualTo(8);
  }

  @Test
  void AC_F33_4_元の投稿の削除と同時の返信は_削除が先なら断られる() throws Exception {
    Team team = team();
    long root = id(posted(team.owner(), team.general(), null, "元の投稿"));
    CountDownLatch locked = new CountDownLatch(1);
    CountDownLatch release = new CountDownLatch(1);
    // 削除を確定させないまま返信を始め、ロックで待たせてから確定させる。
    // 本物の削除も会話の行をロックすることは、PostChangeApiTest の同時の操作のテストで確かめている
    CompletableFuture<Void> deleting =
        CompletableFuture.runAsync(() ->
            db.transaction(configuration -> {
              DSLContext tx = configuration.dsl();
              tx.execute("UPDATE conversations SET last_seq = 2 WHERE id = ?", team.general());
              tx.execute(
                  "UPDATE posts SET body = NULL, deleted_at = now(), change_seq = 2 WHERE id = ?",
                  root);
              locked.countDown();
              release.await();
            }));
    assertThat(locked.await(10, TimeUnit.SECONDS)).isTrue();
    CompletableFuture<Response> replying =
        CompletableFuture.supplyAsync(
            () -> send(team.member(), team.general(), root, "間に合わない", UUID.randomUUID()));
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
    deleting.get(10, TimeUnit.SECONDS);

    assertCode(replying.get(10, TimeUnit.SECONDS), 409, "THREAD_ROOT_DELETED");
    assertThat(lastSeq(team.general())).isEqualTo(2);
    assertThat(main(team.owner(), team.general()).isEmpty()).isTrue();
  }
}
