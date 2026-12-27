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
import org.jooq.DSLContext;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.SpringBootTest.WebEnvironment;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.context.annotation.Import;
import org.springframework.test.context.ActiveProfiles;
import tools.jackson.databind.JsonNode;

/** 投稿のメンション（docs/api.md 3.1、docs/features.md F-37） */
@Import(TestcontainersConfiguration.class)
@SpringBootTest(webEnvironment = WebEnvironment.RANDOM_PORT)
@ActiveProfiles("test")
class MentionApiTest {

  private static final AtomicLong NAMES = new AtomicLong();

  @LocalServerPort private int port;
  @Autowired private DSLContext db;

  private record Person(TestBrowser browser, long id, String username) {}

  private Person signedUp() {
    TestBrowser browser = new TestBrowser(port);
    String username = "m" + Long.toString(System.nanoTime(), 36) + NAMES.incrementAndGet();
    assertThat(
            browser
                .post("/api/auth/signup", Map.of("username", username, "password", "correct horse"))
                .status())
        .isEqualTo(201);
    return new Person(browser, browser.get("/api/me").json().get("id").asLong(), username);
  }

  /** 3人のワークスペース。全員が #general に、オーナーとアリスだけが dev に参加している */
  private record Team(
      long workspace, long general, long dev, Person owner, Person alice, Person bob) {}

  private Team team() {
    Person owner = signedUp();
    Person alice = signedUp();
    Person bob = signedUp();
    JsonNode created = owner.browser().post("/api/workspaces", Map.of("name", "開発")).json();
    long workspace = created.get("id").asLong();
    TestWorkspaces.join(owner.browser(), workspace, alice.browser());
    TestWorkspaces.join(owner.browser(), workspace, bob.browser());
    long dev =
        owner
            .browser()
            .post("/api/workspaces/" + workspace + "/channels", Map.of("name", "dev"))
            .json()
            .get("conversationId")
            .asLong();
    alice.browser().post("/api/channels/" + dev + "/join");
    return new Team(workspace, created.get("generalChannelId").asLong(), dev, owner, alice, bob);
  }

  private static Response send(Person person, long conversation, String body) {
    return person
        .browser()
        .post(
            "/api/conversations/" + conversation + "/posts",
            Map.of("clientPostId", UUID.randomUUID().toString(), "body", body));
  }

  private static JsonNode posted(Person person, long conversation, String body) {
    Response response = send(person, conversation, body);
    assertThat(response.status()).isEqualTo(201);
    return response.json();
  }

  private static long id(JsonNode posted) {
    return posted.get("post").get("id").asLong();
  }

  private static List<Long> mentioned(JsonNode post) {
    List<Long> ids = new ArrayList<>();
    post.get("mentions").forEach(m -> ids.add(m.get("userId").asLong()));
    return ids;
  }

  private static JsonNode list(Person person, long conversation) {
    return person.browser().get("/api/conversations/" + conversation + "/posts").json();
  }

  @Test
  void AC_F37_2_参加者へのメンションは_自分へのものも含めて_表示できる人の情報と一緒に返る() {
    Team team = team();

    JsonNode created =
        posted(
            team.alice(),
            team.general(),
            "@" + team.bob().username() + " と @" + team.alice().username() + " で");

    assertThat(mentioned(created.get("post"))).containsExactly(team.alice().id(), team.bob().id());
    assertThat(created.get("post").get("mentions").get(1).get("username").asString())
        .isEqualTo(team.bob().username());
    assertThat(created.get("users").has(String.valueOf(team.bob().id()))).isTrue();

    // 一覧・スレッド・差分でも、同じ形で返る
    JsonNode list = list(team.owner(), team.general());
    assertThat(list.get("posts").get(0)).isEqualTo(created.get("post"));
    assertThat(list.get("users").has(String.valueOf(team.bob().id()))).isTrue();
    JsonNode thread = team.owner().browser().get("/api/posts/" + id(created) + "/replies").json();
    assertThat(thread.get("root")).isEqualTo(created.get("post"));
    JsonNode changes =
        team.owner()
            .browser()
            .get("/api/conversations/" + team.general() + "/changes?since=0")
            .json();
    assertThat(changes.get("posts").get(0)).isEqualTo(created.get("post"));
  }

  @Test
  void AC_F37_3_参加していない人と_いないユーザーIDと_コードの中は_メンションにならない() {
    Team team = team();
    Person stranger = signedUp();

    JsonNode post =
        posted(
                team.alice(),
                team.dev(),
                "@%s @%s @nobody_here `@%s` a@%s"
                    .formatted(
                        team.bob().username(),
                        stranger.username(),
                        team.owner().username(),
                        team.owner().username()))
            .get("post");

    assertThat(mentioned(post)).isEmpty();
  }

  @Test
  void AC_F37_4_編集すると_メンションが足され_消した人は外れ_投稿を消すとなくなる() {
    Team team = team();
    long post = id(posted(team.alice(), team.general(), "@" + team.bob().username() + " さん"));

    JsonNode edited =
        team.alice()
            .browser()
            .patch("/api/posts/" + post, Map.of("body", "@" + team.owner().username() + " さん"))
            .json();

    assertThat(mentioned(edited.get("post"))).containsExactly(team.owner().id());
    assertThat(edited.get("users").has(String.valueOf(team.owner().id()))).isTrue();
    assertThat(mentioned(list(team.bob(), team.general()).get("posts").get(0)))
        .containsExactly(team.owner().id());

    JsonNode deleted = team.alice().browser().delete("/api/posts/" + post).json();
    assertThat(mentioned(deleted.get("post"))).isEmpty();
    assertThat(db.fetchValue("SELECT count(*) FROM post_mentions WHERE post_id = ?", post))
        .isEqualTo(0L);
  }

  @Test
  void AC_F33_3_返信でもメンションでき_返信しても元の投稿のメンションは残る() {
    Team team = team();
    long root = id(posted(team.alice(), team.general(), "@" + team.bob().username()));

    JsonNode replied =
        team.bob()
            .browser()
            .post(
                "/api/conversations/" + team.general() + "/posts",
                Map.of(
                    "clientPostId",
                    UUID.randomUUID().toString(),
                    "parentId",
                    root,
                    "body",
                    "@" + team.alice().username()))
            .json();

    assertThat(mentioned(replied.get("post"))).containsExactly(team.alice().id());
    assertThat(mentioned(replied.get("root"))).containsExactly(team.bob().id());
  }

  @Test
  void AC_F04_5_退会した人へのメンションは_退会したユーザーとして残り_新しくはメンションできない() {
    Team team = team();
    String body = "@" + team.bob().username() + " さん";
    posted(team.alice(), team.general(), body);
    assertThat(
            team.bob()
                .browser()
                .post("/api/me/withdrawal", Map.of("password", "correct horse"))
                .status())
        .isEqualTo(204);

    assertThat(mentioned(posted(team.alice(), team.general(), body).get("post"))).isEmpty();
    JsonNode list = list(team.alice(), team.general());
    assertThat(mentioned(list.get("posts").get(0))).containsExactly(team.bob().id());
    assertThat(list.get("users").get(String.valueOf(team.bob().id())).get("displayName").asString())
        .isEqualTo("退会したユーザー");
  }

  /** 退会は「人 → 会話」の順に行をロックする。投稿・編集が会話を先に押さえると、互いに待ち合って片方が失敗する */
  @Test
  void メンションされる人の退会と同時の投稿と編集は_互いに待ち合わない() throws Exception {
    Team team = team();
    String body = "@" + team.bob().username() + " さん";
    long post = id(posted(team.alice(), team.general(), "はじめ"));
    CountDownLatch locked = new CountDownLatch(1);
    CountDownLatch waiting = new CountDownLatch(1);
    CompletableFuture<Void> withdrawing =
        CompletableFuture.runAsync(() ->
            db.transaction(configuration -> {
              DSLContext tx = configuration.dsl();
              tx.execute("SELECT 1 FROM users WHERE id = ? FOR UPDATE", team.bob().id());
              locked.countDown();
              waiting.await(20, TimeUnit.SECONDS);
              tx.execute("SELECT 1 FROM conversations WHERE id = ? FOR UPDATE", team.general());
              tx.execute("DELETE FROM conversation_members WHERE user_id = ?", team.bob().id());
            }));
    assertThat(locked.await(10, TimeUnit.SECONDS)).isTrue();
    CompletableFuture<Response> sending =
        CompletableFuture.supplyAsync(() -> send(team.alice(), team.general(), body));
    CompletableFuture<Response> editing =
        CompletableFuture.supplyAsync(
            () -> team.alice().browser().patch("/api/posts/" + post, Map.of("body", body)));
    try {
      await()
          .atMost(Duration.ofSeconds(10))
          .until(() ->
              ((Number)
                          db.fetchValue(
                              "SELECT count(*) FROM pg_stat_activity WHERE wait_event_type = 'Lock'"))
                      .longValue()
                  >= 2);
    } finally {
      waiting.countDown();
    }

    withdrawing.get(10, TimeUnit.SECONDS);
    assertThat(sending.get(10, TimeUnit.SECONDS).status()).isEqualTo(201);
    assertThat(editing.get(10, TimeUnit.SECONDS).status()).isEqualTo(200);
    list(team.alice(), team.general())
        .get("posts")
        .forEach(p -> assertThat(mentioned(p)).isEmpty());
  }
}
