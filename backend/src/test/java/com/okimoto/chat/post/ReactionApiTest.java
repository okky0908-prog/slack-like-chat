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
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.SpringBootTest.WebEnvironment;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.context.annotation.Import;
import org.springframework.test.context.ActiveProfiles;
import tools.jackson.databind.JsonNode;

/** 絵文字リアクション（docs/api.md 2.4・3.1、docs/features.md F-36） */
@Import(TestcontainersConfiguration.class)
@SpringBootTest(webEnvironment = WebEnvironment.RANDOM_PORT)
@ActiveProfiles("test")
class ReactionApiTest {

  private static final AtomicLong NAMES = new AtomicLong();

  @LocalServerPort private int port;
  @Autowired private DSLContext db;

  private record Person(TestBrowser browser, long id, String username) {}

  private Person signedUp() {
    TestBrowser browser = new TestBrowser(port);
    String username = "r" + Long.toString(System.nanoTime(), 36) + NAMES.incrementAndGet();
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

  private static long posted(Person person, long conversation, String body, Long parentId) {
    Map<String, Object> input =
        parentId == null
            ? Map.of("clientPostId", UUID.randomUUID().toString(), "body", body)
            : Map.of(
                "clientPostId", UUID.randomUUID().toString(), "body", body, "parentId", parentId);
    Response response =
        person.browser().post("/api/conversations/" + conversation + "/posts", input);
    assertThat(response.status()).isEqualTo(201);
    return response.json().get("post").get("id").asLong();
  }

  private static String path(long post, String emoji) {
    return "/api/posts/" + post + "/reactions/" + emoji;
  }

  private static Response react(Person person, long post, String emoji) {
    return person.browser().put(path(post, emoji), Map.of());
  }

  private static Response unreact(Person person, long post, String emoji) {
    return person.browser().delete(path(post, emoji));
  }

  /** {@code heart=[9, 12]} の形 */
  private static List<String> reactions(JsonNode post) {
    List<String> found = new ArrayList<>();
    post.get("reactions")
        .forEach(r -> {
          List<Long> ids = new ArrayList<>();
          r.get("userIds").forEach(id -> ids.add(id.asLong()));
          found.add(r.get("emoji").asString() + "=" + ids);
        });
    return found;
  }

  private static JsonNode list(Person person, long conversation) {
    return person.browser().get("/api/conversations/" + conversation + "/posts").json();
  }

  @Test
  void AC_F36_1_AC_F36_2_付けると付けた人が候補の順に返り_変更番号が進み_外すと消える() {
    Team team = team();
    long post = posted(team.alice(), team.general(), "できました", null);

    assertThat(react(team.bob(), post, "tada").status()).isEqualTo(200);
    react(team.bob(), post, "heart");
    JsonNode result = react(team.alice(), post, "heart").json();

    String heart = "heart=[" + team.alice().id() + ", " + team.bob().id() + "]";
    String tada = "tada=[" + team.bob().id() + "]";
    assertThat(reactions(result.get("post"))).containsExactly(heart, tada);
    assertThat(result.get("post").get("changeSeq").asLong()).isEqualTo(4);
    assertThat(result.get("post").get("body").asString()).isEqualTo("できました");
    assertThat(result.get("post").get("editedAt").isNull()).isTrue();
    // 付けた人の名前を出せる
    JsonNode list = list(team.owner(), team.general());
    assertThat(list.get("posts").get(0)).isEqualTo(result.get("post"));
    assertThat(list.get("users").has(String.valueOf(team.bob().id()))).isTrue();
    // 切れていた画面は、差分で受け取る
    assertThat(
            team.owner()
                .browser()
                .get("/api/conversations/" + team.general() + "/changes?since=3")
                .json()
                .get("posts")
                .get(0))
        .isEqualTo(result.get("post"));

    JsonNode removed = unreact(team.bob(), post, "heart").json();
    assertThat(reactions(removed.get("post")))
        .containsExactly("heart=[" + team.alice().id() + "]", tada);
    assertThat(removed.get("post").get("changeSeq").asLong()).isEqualTo(5);
  }

  @Test
  void AC_F36_3_もう一度付けても外しても結果は同じで_変更番号は進まない() {
    Team team = team();
    long post = posted(team.alice(), team.general(), "本文", null);

    react(team.bob(), post, "pray");
    Response again = react(team.bob(), post, "pray");
    assertThat(again.status()).isEqualTo(200);
    assertThat(reactions(again.json().get("post")))
        .containsExactly("pray=[" + team.bob().id() + "]");
    assertThat(again.json().get("post").get("changeSeq").asLong()).isEqualTo(2);

    // 付けていない人が外しても、ほかの人のものは残る
    Response others = unreact(team.alice(), post, "pray");
    assertThat(others.status()).isEqualTo(200);
    assertThat(reactions(others.json().get("post"))).hasSize(1);

    unreact(team.bob(), post, "pray");
    JsonNode removed = unreact(team.bob(), post, "pray").json().get("post");
    assertThat(reactions(removed)).isEmpty();
    assertThat(removed.get("changeSeq").asLong()).isEqualTo(3);
    assertThat(list(team.alice(), team.general()).get("lastSeq").asLong()).isEqualTo(3);
  }

  @Test
  void AC_F36_3_3人が同時に続けて付けても_1人1回で数が合う() {
    Team team = team();
    long post = posted(team.alice(), team.general(), "本文", null);
    CountDownLatch start = new CountDownLatch(1);

    List<CompletableFuture<Integer>> all = new ArrayList<>();
    for (Person person : List.of(team.owner(), team.alice(), team.bob())) {
      for (int i = 0; i < 3; i++) {
        all.add(
            CompletableFuture.supplyAsync(() -> {
              try {
                start.await();
              } catch (InterruptedException e) {
                throw new IllegalStateException(e);
              }
              return react(person, post, "joy").status();
            }));
      }
    }
    start.countDown();

    assertThat(all.stream().map(CompletableFuture::join)).containsOnly(200);
    JsonNode list = list(team.alice(), team.general());
    assertThat(reactions(list.get("posts").get(0)))
        .containsExactly(
            "joy=[" + team.owner().id() + ", " + team.alice().id() + ", " + team.bob().id() + "]");
    // 進んだのは、増えた3人の分だけ
    assertThat(list.get("lastSeq").asLong()).isEqualTo(4);
  }

  @ParameterizedTest
  @ValueSource(strings = {"thumbs_up", "heart", "joy", "tada", "open_mouth", "pray"})
  void AC_F36_4_候補の6個は付けられる(String emoji) {
    Team team = team();
    long post = posted(team.alice(), team.general(), "本文", null);

    assertThat(reactions(react(team.alice(), post, emoji).json().get("post")))
        .containsExactly(emoji + "=[" + team.alice().id() + "]");
  }

  @ParameterizedTest
  @ValueSource(strings = {"fire", "HEART", "%F0%9F%91%8D"})
  void AC_F36_4_候補のほかの絵文字は_付けることも外すこともできない(String emoji) {
    Team team = team();
    long post = posted(team.alice(), team.general(), "本文", null);

    for (Response response :
        List.of(react(team.alice(), post, emoji), unreact(team.alice(), post, emoji))) {
      assertThat(response.status()).isEqualTo(400);
      assertThat(response.json().get("errors").get(0).get("field").asString()).isEqualTo("emoji");
    }
    assertThat(reactions(list(team.alice(), team.general()).get("posts").get(0))).isEmpty();
  }

  @Test
  void AC_F36_4_消えた投稿には付けられず_消すとリアクションも消える() {
    Team team = team();
    long post = posted(team.alice(), team.general(), "本文", null);
    react(team.bob(), post, "heart");

    JsonNode deleted = team.alice().browser().delete("/api/posts/" + post).json();

    assertThat(reactions(deleted.get("post"))).isEmpty();
    assertThat(react(team.bob(), post, "joy").status()).isEqualTo(404);
    assertThat(unreact(team.bob(), post, "heart").status()).isEqualTo(404);
    assertThat(db.fetchValue("SELECT count(*) FROM reactions WHERE post_id = ?", post))
        .isEqualTo(0L);
  }

  @Test
  void AC_C_2_AC_C_3_参加していないチャンネルの投稿には_ない投稿と同じ応答で_付けられない() {
    Team team = team();
    long post = posted(team.alice(), team.dev(), "本文", null);
    long missing = Long.MAX_VALUE;

    for (String emoji : List.of("heart", "pray")) {
      Response hidden = react(team.bob(), post, emoji);
      assertThat(hidden.status()).isEqualTo(404);
      assertThat(hidden.json().get("code"))
          .isEqualTo(react(team.bob(), missing, emoji).json().get("code"));
      assertThat(unreact(team.bob(), post, emoji).status()).isEqualTo(404);
    }
    assertThat(reactions(list(team.alice(), team.dev()).get("posts").get(0))).isEmpty();
  }

  @Test
  void AC_F33_3_返信にも付けられ_元の投稿の返信の数は変わらない() {
    Team team = team();
    long root = posted(team.alice(), team.general(), "元", null);
    long reply = posted(team.bob(), team.general(), "返信", root);

    JsonNode result = react(team.alice(), reply, "thumbs_up").json();

    assertThat(result.get("root").isNull()).isTrue();
    JsonNode thread = team.bob().browser().get("/api/posts/" + root + "/replies").json();
    assertThat(reactions(thread.get("posts").get(0)))
        .containsExactly("thumbs_up=[" + team.alice().id() + "]");
    assertThat(thread.get("root").get("replyCount").asInt()).isEqualTo(1);
  }

  @Test
  void リアクションではメンションは消えず_編集ではリアクションは消えない() {
    Team team = team();
    long post = posted(team.alice(), team.general(), "@" + team.bob().username() + " さん", null);

    JsonNode reacted = react(team.owner(), post, "heart").json();
    assertThat(reacted.get("post").get("mentions")).hasSize(1);

    JsonNode edited =
        team.alice().browser().patch("/api/posts/" + post, Map.of("body", "直した")).json();
    assertThat(reactions(edited.get("post"))).containsExactly("heart=[" + team.owner().id() + "]");
  }

  @Test
  void AC_F04_5_付けた人が退会しても_リアクションは残り_名前は退会したユーザーになる() {
    Team team = team();
    long post = posted(team.alice(), team.general(), "本文", null);
    react(team.bob(), post, "heart");
    assertThat(
            team.bob()
                .browser()
                .post("/api/me/withdrawal", Map.of("password", "correct horse"))
                .status())
        .isEqualTo(204);

    JsonNode list = list(team.alice(), team.general());

    assertThat(reactions(list.get("posts").get(0)))
        .containsExactly("heart=[" + team.bob().id() + "]");
    assertThat(list.get("users").get(String.valueOf(team.bob().id())).get("displayName").asString())
        .isEqualTo("退会したユーザー");
  }

  /** 退会は「人 → 会話」の順に行をロックする。リアクションが会話を先に押さえると、互いに待ち合って片方が失敗する */
  @Test
  void 本人の退会と同時のリアクションは_互いに待ち合わない() throws Exception {
    Team team = team();
    long post = posted(team.alice(), team.general(), "本文", null);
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
    CompletableFuture<Response> reacting =
        CompletableFuture.supplyAsync(() -> react(team.bob(), post, "heart"));
    try {
      await()
          .atMost(Duration.ofSeconds(10))
          .until(() ->
              ((Number)
                          db.fetchValue(
                              "SELECT count(*) FROM pg_stat_activity WHERE wait_event_type = 'Lock'"))
                      .longValue()
                  >= 1);
    } finally {
      waiting.countDown();
    }

    withdrawing.get(10, TimeUnit.SECONDS);
    // 参加者でなくなったので、付かない
    assertThat(reacting.get(10, TimeUnit.SECONDS).status()).isEqualTo(404);
    assertThat(reactions(list(team.alice(), team.general()).get("posts").get(0))).isEmpty();
  }
}
