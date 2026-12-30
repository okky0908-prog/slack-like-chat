package com.okimoto.chat.post;

import static org.assertj.core.api.Assertions.assertThat;

import com.okimoto.chat.support.TestBrowser;
import com.okimoto.chat.support.TestBrowser.Response;
import com.okimoto.chat.support.TestWorkspaces;
import com.okimoto.chat.support.TestcontainersConfiguration;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicLong;
import java.util.stream.IntStream;
import org.jooq.DSLContext;
import org.jspecify.annotations.Nullable;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.SpringBootTest.WebEnvironment;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.context.annotation.Import;
import org.springframework.test.context.ActiveProfiles;
import tools.jackson.databind.JsonNode;

/** 検索と絞り込み、投稿の1件（docs/api.md 2.4・2.6、docs/features.md F-38・F-43） */
@Import(TestcontainersConfiguration.class)
@SpringBootTest(webEnvironment = WebEnvironment.RANDOM_PORT)
@ActiveProfiles("test")
class SearchApiTest {

  private static final AtomicLong NAMES = new AtomicLong();

  @LocalServerPort private int port;
  @Autowired private DSLContext db;

  private record Person(TestBrowser browser, long id) {}

  private Person signedUp() {
    TestBrowser browser = new TestBrowser(port);
    String username = "s" + Long.toString(System.nanoTime(), 36) + NAMES.incrementAndGet();
    assertThat(
            browser
                .post("/api/auth/signup", Map.of("username", username, "password", "correct horse"))
                .status())
        .isEqualTo(201);
    return new Person(browser, browser.get("/api/me").json().get("id").asLong());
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

  private static long posted(Person person, long conversation, String body) {
    return posted(person, conversation, body, null);
  }

  private static long posted(
      Person person, long conversation, String body, @Nullable Long parentId) {
    String id = UUID.randomUUID().toString();
    Response response =
        person
            .browser()
            .post(
                "/api/conversations/" + conversation + "/posts",
                parentId == null
                    ? Map.of("clientPostId", id, "body", body)
                    : Map.of("clientPostId", id, "body", body, "parentId", parentId));
    assertThat(response.status()).isEqualTo(201);
    return response.json().get("post").get("id").asLong();
  }

  /**
   * @param conditions {@code q}, {@code 言葉} のように、名前と値を並べる
   */
  private static Response search(Person person, long workspace, Object... conditions) {
    StringBuilder query = new StringBuilder();
    for (int i = 0; i < conditions.length; i += 2) {
      query
          .append(i == 0 ? "?" : "&")
          .append(conditions[i])
          .append("=")
          .append(URLEncoder.encode(String.valueOf(conditions[i + 1]), StandardCharsets.UTF_8));
    }
    return person.browser().get("/api/workspaces/" + workspace + "/search" + query);
  }

  private static List<Long> ids(JsonNode result) {
    List<Long> ids = new ArrayList<>();
    result.get("posts").forEach(p -> ids.add(p.get("id").asLong()));
    return ids;
  }

  private static List<Long> found(Person person, long workspace, Object... conditions) {
    Response response = search(person, workspace, conditions);
    assertThat(response.status()).isEqualTo(200);
    JsonNode result = response.json();
    List<Long> ids = ids(result);
    assertThat(result.get("total").asInt()).isEqualTo(ids.size());
    return ids;
  }

  @ParameterizedTest
  @CsvSource({
    "見, 1文字",
    "積も, 語の途中の2文字",
    "見積もり, 語の全部",
    "'見積 API', 空白で区切った語をすべて含む",
    "'API　見積', 全角の空白でも区切り、順番は問わない",
    "aPi, 英字の大文字と小文字は区別しない",
    "' 見積 ', 前後の空白は除く"
  })
  void AC_F38_1_日本語の1文字でも語の途中でも見つかる(String q, String reason) {
    Team team = team();
    long hit = posted(team.alice(), team.general(), "お見積もりのApiを直しました");
    posted(team.alice(), team.general(), "関係のない投稿");

    assertThat(found(team.bob(), team.workspace(), "q", q)).as(reason).containsExactly(hit);
  }

  @Test
  void AC_F38_1_すべての語を含まなければ_見つからない() {
    Team team = team();
    posted(team.alice(), team.general(), "見積もりを直しました");

    assertThat(found(team.bob(), team.workspace(), "q", "見積 API")).isEmpty();
  }

  @ParameterizedTest
  @CsvSource({"100%, 100%です, 1000です", "a_b, a_bです, acbです", "a\\b, a\\bです, abです"})
  void AC_F38_1_LIKEの記号は_ただの文字として探す(String q, String hit, String other) {
    Team team = team();
    long expected = posted(team.alice(), team.general(), hit);
    posted(team.alice(), team.general(), other);

    assertThat(found(team.bob(), team.workspace(), "q", q)).containsExactly(expected);
  }

  @Test
  void AC_F38_2_AC_C_2_参加していない_退出したチャンネルと他人のDMは_件数にも出ない() {
    Team team = team();
    long inDev = posted(team.alice(), team.dev(), "秘密の話");
    long dm =
        team.owner()
            .browser()
            .post(
                "/api/workspaces/" + team.workspace() + "/dms", Map.of("userId", team.alice().id()))
            .json()
            .get("conversationId")
            .asLong();
    long inDm = posted(team.owner(), dm, "秘密の相談");

    assertThat(found(team.alice(), team.workspace(), "q", "秘密")).containsExactly(inDm, inDev);
    assertThat(found(team.bob(), team.workspace(), "q", "秘密")).isEmpty();
    assertThat(
            team.alice().browser().delete("/api/channels/" + team.dev() + "/members/me").status())
        .isEqualTo(204);
    assertThat(found(team.alice(), team.workspace(), "q", "秘密")).containsExactly(inDm);
  }

  @Test
  void AC_F38_2_チャンネルから外された人には_そのチャンネルの投稿だけが出なくなる() {
    Team team = team();
    long inGeneral = posted(team.owner(), team.general(), "秘密ではない話");
    long inDev = posted(team.alice(), team.dev(), "秘密の話");
    assertThat(found(team.alice(), team.workspace(), "q", "秘密")).containsExactly(inDev, inGeneral);

    assertThat(
            team.owner()
                .browser()
                .delete("/api/channels/" + team.dev() + "/members/" + team.alice().id())
                .status())
        .isEqualTo(204);

    assertThat(found(team.alice(), team.workspace(), "q", "秘密")).containsExactly(inGeneral);
  }

  @Test
  void AC_F38_2_ほかのワークスペースの投稿は出ず_メンバーでなければ404() {
    Team team = team();
    JsonNode other = team.alice().browser().post("/api/workspaces", Map.of("name", "別")).json();
    posted(team.alice(), other.get("generalChannelId").asLong(), "同じ言葉");
    long here = posted(team.alice(), team.general(), "同じ言葉");

    assertThat(found(team.alice(), team.workspace(), "q", "同じ")).containsExactly(here);
    assertThat(search(team.bob(), other.get("id").asLong(), "q", "同じ").status()).isEqualTo(404);
    assertThat(search(team.bob(), Long.MAX_VALUE, "q", "同じ").status()).isEqualTo(404);
    // キックされると、行の残っている DM も含めて探せない
    team.owner()
        .browser()
        .delete("/api/workspaces/" + team.workspace() + "/members/" + team.alice().id());
    assertThat(search(team.alice(), team.workspace(), "q", "同じ").status()).isEqualTo(404);
  }

  @Test
  void AC_F38_3_編集後の本文で見つかり_編集前の本文と削除した投稿は見つからない() {
    Team team = team();
    long edited = posted(team.alice(), team.general(), "古い言葉");
    team.alice().browser().patch("/api/posts/" + edited, Map.of("body", "新しい言葉"));
    long deleted = posted(team.alice(), team.general(), "消す言葉");
    team.alice().browser().delete("/api/posts/" + deleted);

    assertThat(found(team.bob(), team.workspace(), "q", "言葉")).containsExactly(edited);
    assertThat(found(team.bob(), team.workspace(), "q", "古い")).isEmpty();
    // 語がないときも、消えた投稿は出ない
    assertThat(found(team.bob(), team.workspace(), "from", team.alice().id()))
        .containsExactly(edited);
  }

  @Test
  void AC_F21_2_削除したチャンネルの投稿は_検索に残らない() {
    Team team = team();
    posted(team.alice(), team.dev(), "消える話");
    assertThat(found(team.alice(), team.workspace(), "q", "消える")).hasSize(1);

    assertThat(team.owner().browser().delete("/api/channels/" + team.dev()).status())
        .isEqualTo(204);

    assertThat(found(team.alice(), team.workspace(), "q", "消える")).isEmpty();
  }

  @Test
  void AC_F38_4_返信も見つかり_投稿は一覧と同じ形で_人の情報と一緒に返る() {
    Team team = team();
    long root = posted(team.alice(), team.general(), "元の投稿");
    long reply = posted(team.bob(), team.general(), "返信の言葉", root);

    JsonNode result = search(team.alice(), team.workspace(), "q", "返信の").json();

    assertThat(ids(result)).containsExactly(reply);
    JsonNode thread = team.alice().browser().get("/api/posts/" + root + "/replies").json();
    assertThat(result.get("posts").get(0)).isEqualTo(thread.get("posts").get(0));
    assertThat(result.get("posts").get(0).get("parentId").asLong()).isEqualTo(root);
    assertThat(result.get("users").has(String.valueOf(team.bob().id()))).isTrue();
  }

  @Test
  void AC_F38_5_新しい順に20件ずつ返り_続きは抜けも重複もなく_件数は全部の数になる() {
    Team team = team();
    List<Long> all =
        new ArrayList<>(
            IntStream.rangeClosed(1, 41)
                .mapToObj(i -> posted(team.alice(), team.general(), "同じ言葉" + i))
                .toList());
    List<Long> newestFirst = all.reversed();

    JsonNode first = search(team.bob(), team.workspace(), "q", "言葉").json();
    // 読んでいる間に増えても、続きはずれない
    posted(team.alice(), team.general(), "あとの言葉");
    JsonNode second =
        search(team.bob(), team.workspace(), "q", "言葉", "olderThan", ids(first).getLast()).json();
    JsonNode third =
        search(team.bob(), team.workspace(), "q", "言葉", "olderThan", ids(second).getLast()).json();

    assertThat(first.get("total").asInt()).isEqualTo(41);
    assertThat(ids(first)).isEqualTo(newestFirst.subList(0, 20));
    assertThat(first.get("hasMore").asBoolean()).isTrue();
    assertThat(second.get("total").asInt()).isEqualTo(42);
    assertThat(ids(second)).isEqualTo(newestFirst.subList(20, 40));
    assertThat(second.get("hasMore").asBoolean()).isTrue();
    assertThat(ids(third)).isEqualTo(newestFirst.subList(40, 41));
    assertThat(third.get("hasMore").asBoolean()).isFalse();
  }

  @Test
  void AC_F43_1_AC_F43_3_人と場所で絞り込め_組み合わせられ_見られない場所は見つからない() {
    Team team = team();
    long a = posted(team.alice(), team.general(), "案その1");
    long b = posted(team.bob(), team.general(), "案その2");
    long c = posted(team.alice(), team.dev(), "案その3");
    long d = posted(team.alice(), team.dev(), "別の話");
    Person owner = team.owner();
    long w = team.workspace();

    assertThat(found(owner, w, "from", team.alice().id())).containsExactly(d, c, a);
    assertThat(found(owner, w, "in", team.general())).containsExactly(b, a);
    assertThat(found(owner, w, "q", "案", "from", team.alice().id(), "in", team.dev()))
        .containsExactly(c);
    assertThat(found(team.bob(), w, "in", team.dev())).isEmpty();
    assertThat(found(team.bob(), w, "in", Long.MAX_VALUE)).isEmpty();
  }

  @Test
  void AC_F43_2_始まりの時刻ちょうどは含み_終わりの時刻ちょうどは含まない() {
    Team team = team();
    List<Long> ids =
        List.of(
                "2026-12-01T14:59:59.999999Z",
                "2026-12-01T15:00:00Z",
                "2026-12-02T14:59:59.999999Z",
                "2026-12-02T15:00:00Z")
            .stream()
            .map(at -> {
              long id = posted(team.alice(), team.general(), at);
              db.execute("UPDATE posts SET created_at = ?::timestamptz WHERE id = ?", at, id);
              return id;
            })
            .toList();
    String after = "2026-12-01T15:00:00.000Z";
    String before = "2026-12-02T15:00:00.000Z";
    long w = team.workspace();

    assertThat(found(team.bob(), w, "after", after, "before", before))
        .containsExactly(ids.get(2), ids.get(1));
    assertThat(found(team.bob(), w, "after", after))
        .containsExactly(ids.get(3), ids.get(2), ids.get(1));
    assertThat(found(team.bob(), w, "before", before))
        .containsExactly(ids.get(2), ids.get(1), ids.get(0));
  }

  @Test
  void 言葉は100文字まで_条件が1つもなければ探さない() {
    Team team = team();
    long w = team.workspace();
    String hundred = "😀".repeat(100);
    long hit = posted(team.alice(), team.general(), hundred);

    assertThat(found(team.bob(), w, "q", hundred)).containsExactly(hit);
    assertThat(code(search(team.bob(), w, "q", hundred + "a"))).isEqualTo("q TOO_LONG");
    assertThat(code(search(team.bob(), w))).isEqualTo("q REQUIRED");
    assertThat(code(search(team.bob(), w, "q", " 　"))).isEqualTo("q REQUIRED");
    // 絞り込みがあれば、言葉はなくてもよい
    assertThat(found(team.bob(), w, "q", "", "in", team.general())).containsExactly(hit);
  }

  private static String code(Response response) {
    assertThat(response.status()).isEqualTo(400);
    JsonNode error = response.json().get("errors").get(0);
    return error.get("field").asString() + " " + error.get("code").asString();
  }

  @ParameterizedTest
  @ValueSource(
      strings = {
        "q=%00",
        "from=a",
        "in=a",
        "after=2026-12-01",
        "before=a",
        "after=%2B1000000000-01-01T00:00:00Z",
        "q=a&olderThan=a"
      })
  void 決まりの外の条件は_400になる(String query) {
    Team team = team();

    assertThat(
            team.bob()
                .browser()
                .get("/api/workspaces/" + team.workspace() + "/search?" + query)
                .status())
        .isEqualTo(400);
  }

  @Test
  void 検索の索引が使われる() {
    // 少ない行では全件を見るほうが速いので、索引を使えるかだけを見る
    String plan =
        db.transactionResult(configuration -> {
          DSLContext tx = configuration.dsl();
          tx.execute("SET LOCAL enable_seqscan = off");
          tx.execute("SET LOCAL enable_indexscan = off");
          return tx.fetch(
                  "EXPLAIN SELECT id FROM posts WHERE deleted_at IS NULL AND lower(body) LIKE lower('%見積%')")
              .toString();
        });

    assertThat(plan).contains("posts_search");
  }

  @Test
  void AC_F39_3_投稿の1件は_参加者だけが場所を知れて_ない_消えた_見られないものは404() {
    Team team = team();
    long root = posted(team.alice(), team.dev(), "元");
    long reply = posted(team.owner(), team.dev(), "返信", root);

    JsonNode result = team.alice().browser().get("/api/posts/" + reply).json();

    assertThat(result.get("post").get("conversationId").asLong()).isEqualTo(team.dev());
    assertThat(result.get("post").get("parentId").asLong()).isEqualTo(root);
    assertThat(result.get("post").get("seq").asLong()).isEqualTo(2);
    assertThat(result.get("users").has(String.valueOf(team.owner().id()))).isTrue();
    assertThat(team.bob().browser().get("/api/posts/" + reply).status()).isEqualTo(404);
    assertThat(team.alice().browser().get("/api/posts/" + Long.MAX_VALUE).status()).isEqualTo(404);
    team.owner().browser().delete("/api/posts/" + reply);
    assertThat(team.alice().browser().get("/api/posts/" + reply).status()).isEqualTo(404);
  }
}
