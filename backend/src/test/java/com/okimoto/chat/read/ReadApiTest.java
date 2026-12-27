package com.okimoto.chat.read;

import static org.assertj.core.api.Assertions.assertThat;

import com.okimoto.chat.support.TestBrowser;
import com.okimoto.chat.support.TestBrowser.Response;
import com.okimoto.chat.support.TestWorkspaces;
import com.okimoto.chat.support.TestcontainersConfiguration;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.atomic.AtomicLong;
import org.jooq.DSLContext;
import org.jspecify.annotations.Nullable;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.SpringBootTest.WebEnvironment;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.context.annotation.Import;
import org.springframework.test.context.ActiveProfiles;
import tools.jackson.databind.JsonNode;

/** 既読の位置と未読の数（docs/api.md 2.6・3.2、docs/features.md F-50・F-52） */
@Import(TestcontainersConfiguration.class)
@SpringBootTest(webEnvironment = WebEnvironment.RANDOM_PORT)
@ActiveProfiles("test")
class ReadApiTest {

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

  private static long seq(Person person, long post) {
    return person.browser().get("/api/posts/" + post).json().get("post").get("seq").asLong();
  }

  private static Response read(Person person, long conversation, long seq) {
    return person.browser().put("/api/conversations/" + conversation + "/read", Map.of("seq", seq));
  }

  private static Response unreadFrom(Person person, long conversation, long post) {
    return person
        .browser()
        .put("/api/conversations/" + conversation + "/unread-from", Map.of("postId", post));
  }

  private static JsonNode sidebar(Person person, long workspace) {
    return person.browser().get("/api/workspaces/" + workspace + "/sidebar").json();
  }

  private static boolean hasUnread(Person person, Team team, long channel) {
    for (JsonNode c : sidebar(person, team.workspace()).get("channels")) {
      if (c.get("conversationId").asLong() == channel) {
        return c.get("hasUnread").asBoolean();
      }
    }
    throw new AssertionError("サイドバーにない");
  }

  private static int dmUnread(Person person, Team team) {
    return sidebar(person, team.workspace()).get("dms").get(0).get("unreadCount").asInt();
  }

  private static boolean workspaceUnread(Person person, long workspace) {
    for (JsonNode w : person.browser().get("/api/workspaces").json()) {
      if (w.get("id").asLong() == workspace) {
        return w.get("hasUnread").asBoolean();
      }
    }
    throw new AssertionError("一覧にない");
  }

  private static long dm(Team team, Person from, Person to) {
    return from.browser()
        .post("/api/workspaces/" + team.workspace() + "/dms", Map.of("userId", to.id()))
        .json()
        .get("conversationId")
        .asLong();
  }

  /** {@code [joined_seq, read_seq, max_read_seq]} */
  private List<Long> positions(long conversation, Person person) {
    var row =
        db.fetchSingle(
            "SELECT joined_seq, read_seq, max_read_seq FROM conversation_members"
                + " WHERE conversation_id = ? AND user_id = ?",
            conversation,
            person.id());
    return List.of(row.get(0, Long.class), row.get(1, Long.class), row.get(2, Long.class));
  }

  private static void assertState(Response response, long readSeq, long lastSeq, int unread) {
    assertThat(response.status()).isEqualTo(200);
    assertThat(response.json().get("readSeq").asLong()).isEqualTo(readSeq);
    assertThat(response.json().get("lastSeq").asLong()).isEqualTo(lastSeq);
    assertThat(response.json().get("unreadCount").asInt()).isEqualTo(unread);
  }

  /** 未読に数えるかのデシジョンテーブル（docs/database.md 5章：番号・返信・削除・書いた人） */
  @Test
  void AC_F50_2_AC_F50_3_未読は_読んだ位置より後の_本体の_消えていない_他人の投稿だけを数える() {
    Team team = team();
    long dm = dm(team, team.owner(), team.alice());
    long first = posted(team.owner(), dm, "1");
    assertThat(dmUnread(team.alice(), team)).isEqualTo(1);
    // 書いた人には数えない
    assertThat(dmUnread(team.owner(), team)).isZero();

    long second = posted(team.owner(), dm, "2");
    posted(team.owner(), dm, "返信", second);
    posted(team.alice(), dm, "自分の投稿");
    assertThat(dmUnread(team.alice(), team)).isEqualTo(2);

    team.owner().browser().delete("/api/posts/" + first);
    assertThat(dmUnread(team.alice(), team)).isEqualTo(1);
    // 返信が残っていて「削除されました」と出る投稿も、数えない
    team.owner().browser().delete("/api/posts/" + second);
    assertThat(dmUnread(team.alice(), team)).isZero();
  }

  @Test
  void AC_F50_1_AC_F50_3_チャンネルは未読の有無を返し_参加した直後は未読がない() {
    Team team = team();
    posted(team.owner(), team.dev(), "参加する前");
    team.bob().browser().post("/api/channels/" + team.dev() + "/join");

    assertThat(hasUnread(team.bob(), team, team.dev())).isFalse();
    assertThat(hasUnread(team.alice(), team, team.dev())).isTrue();
    assertThat(hasUnread(team.owner(), team, team.dev())).isFalse();
    assertThat(hasUnread(team.alice(), team, team.general())).isFalse();

    posted(team.owner(), team.dev(), "参加したあと");
    assertThat(hasUnread(team.bob(), team, team.dev())).isTrue();
  }

  @ParameterizedTest
  @CsvSource({"99, 99", "100, 100", "101, 100"})
  void AC_F50_4_未読の数は100で打ち切る(int posts, int expected) {
    Team team = team();
    long dm = dm(team, team.owner(), team.alice());
    posted(team.owner(), dm, "1");
    db.execute(
        "INSERT INTO posts (conversation_id, author_id, client_post_id, body, seq, change_seq)"
            + " SELECT ?, ?, gen_random_uuid(), 'x', n, n FROM generate_series(2, ?) n",
        dm,
        team.owner().id(),
        posts);

    assertThat(dmUnread(team.alice(), team)).isEqualTo(expected);
  }

  @Test
  void AC_F52_1_AC_F52_5_読んだ位置は進むだけで_会話の番号を超えない() {
    Team team = team();
    long one = seq(team.owner(), posted(team.owner(), team.general(), "1"));
    long two = seq(team.owner(), posted(team.owner(), team.general(), "2"));
    long three = seq(team.owner(), posted(team.owner(), team.general(), "3"));

    assertState(read(team.alice(), team.general(), two), two, three, 1);
    assertThat(hasUnread(team.alice(), team, team.general())).isTrue();
    // 別の端末から、古い位置が遅れて届いた
    assertState(read(team.alice(), team.general(), one), two, three, 1);
    assertThat(positions(team.general(), team.alice())).containsExactly(0L, two, two);

    assertState(read(team.alice(), team.general(), three + 100), three, three, 0);
    assertThat(hasUnread(team.alice(), team, team.general())).isFalse();
    assertThat(positions(team.general(), team.alice())).containsExactly(0L, three, three);
    // ほかの人の位置は変わらない
    assertThat(positions(team.general(), team.bob())).containsExactly(0L, 0L, 0L);
  }

  @Test
  void AC_F52_4_ここから未読にすると_その投稿から後が未読に戻り_一番進んだ位置は戻らない() {
    Team team = team();
    long dm = dm(team, team.owner(), team.alice());
    posted(team.owner(), dm, "1");
    long two = posted(team.owner(), dm, "2");
    long three = posted(team.owner(), dm, "3");
    long last = seq(team.owner(), three);
    read(team.alice(), dm, last);

    long from = seq(team.owner(), two);
    assertState(unreadFrom(team.alice(), dm, two), from - 1, last, 2);
    assertThat(dmUnread(team.alice(), team)).isEqualTo(2);
    assertThat(positions(dm, team.alice())).containsExactly(0L, from - 1, last);
    // まだ読んでいない投稿を選んでも、手前の投稿を既読にしない
    assertState(unreadFrom(team.alice(), dm, three), from - 1, last, 2);
    // 開き直して途中まで読んでも、一番進んだ位置は変わらない
    assertState(read(team.alice(), dm, from), from, last, 1);
    assertThat(positions(dm, team.alice())).containsExactly(0L, from, last);
    assertState(read(team.alice(), dm, last), last, last, 0);
  }

  @Test
  void ここから未読にできるのは_その会話の本体の_消えていない投稿だけ() {
    Team team = team();
    long root = posted(team.owner(), team.general(), "元の投稿");
    long reply = posted(team.owner(), team.general(), "返信", root);
    long elsewhere = posted(team.owner(), team.dev(), "別の会話");
    long gone = posted(team.owner(), team.general(), "消す");
    team.owner().browser().delete("/api/posts/" + gone);

    for (long post : List.of(reply, elsewhere, gone, 999_999_999L)) {
      assertThat(unreadFrom(team.alice(), team.general(), post).status()).isEqualTo(404);
    }
  }

  @Test
  void AC_C_2_参加していない会話と_抜けたワークスペースの既読は変えられず404() {
    Team team = team();
    long post = posted(team.owner(), team.dev(), "1");
    assertThat(read(team.bob(), team.dev(), 1).status()).isEqualTo(404);
    assertThat(unreadFrom(team.bob(), team.dev(), post).status()).isEqualTo(404);
    assertThat(read(team.bob(), 999_999_999L, 1).status()).isEqualTo(404);

    // DM の参加の行は、キックされても残る
    long dm = dm(team, team.owner(), team.alice());
    long inDm = posted(team.owner(), dm, "1");
    team.owner()
        .browser()
        .delete("/api/workspaces/" + team.workspace() + "/members/" + team.alice().id());
    assertThat(read(team.alice(), dm, 1).status()).isEqualTo(404);
    assertThat(unreadFrom(team.alice(), dm, inDm).status()).isEqualTo(404);
    assertThat(positions(dm, team.alice())).containsExactly(0L, 0L, 0L);
  }

  @Test
  void 番号のない依頼は400() {
    Team team = team();
    String path = "/api/conversations/" + team.general();
    assertThat(team.alice().browser().put(path + "/read", Map.of()).status()).isEqualTo(400);
    assertThat(team.alice().browser().put(path + "/unread-from", Map.of()).status()).isEqualTo(400);
  }

  @Test
  void AC_F52_3_投稿の一覧は_未読の始まりの番号と読んだ位置を返す() {
    Team team = team();
    String path = "/api/conversations/" + team.general() + "/posts";
    long one = seq(team.owner(), posted(team.owner(), team.general(), "1"));
    posted(team.alice(), team.general(), "自分の投稿");
    long three = seq(team.owner(), posted(team.owner(), team.general(), "3"));

    JsonNode before = team.alice().browser().get(path).json();
    assertThat(before.get("readSeq").asLong()).isZero();
    assertThat(before.get("firstUnreadSeq").asLong()).isEqualTo(one);

    read(team.alice(), team.general(), one);
    JsonNode partly = team.alice().browser().get(path).json();
    assertThat(partly.get("readSeq").asLong()).isEqualTo(one);
    // 間の自分の投稿は飛ばす
    assertThat(partly.get("firstUnreadSeq").asLong()).isEqualTo(three);

    read(team.alice(), team.general(), three);
    assertThat(team.alice().browser().get(path).json().get("firstUnreadSeq").isNull()).isTrue();
  }

  @Test
  void AC_F13_2_ワークスペースの一覧に_チャンネルかDMの未読の有無が出る() {
    Team team = team();
    assertThat(workspaceUnread(team.alice(), team.workspace())).isFalse();

    long inDev = seq(team.owner(), posted(team.owner(), team.dev(), "1"));
    assertThat(workspaceUnread(team.alice(), team.workspace())).isTrue();
    // 参加していないチャンネルと、自分の投稿では付かない
    assertThat(workspaceUnread(team.bob(), team.workspace())).isFalse();
    assertThat(workspaceUnread(team.owner(), team.workspace())).isFalse();

    read(team.alice(), team.dev(), inDev);
    assertThat(workspaceUnread(team.alice(), team.workspace())).isFalse();
    posted(team.owner(), dm(team, team.owner(), team.alice()), "DM");
    assertThat(workspaceUnread(team.alice(), team.workspace())).isTrue();

    // 名前を変えたときの応答も、一覧と同じ形
    posted(team.alice(), team.general(), "オーナーの未読");
    JsonNode renamed =
        team.owner()
            .browser()
            .patch("/api/workspaces/" + team.workspace(), Map.of("name", "新しい名前"))
            .json();
    assertThat(renamed.get("hasUnread").asBoolean()).isTrue();
  }

  @Test
  void AC_F21_2_消えたチャンネルの未読は_ワークスペースの一覧にも残らない() {
    Team team = team();
    posted(team.owner(), team.dev(), "1");
    team.owner().browser().delete("/api/channels/" + team.dev());

    assertThat(workspaceUnread(team.alice(), team.workspace())).isFalse();
  }

  @Test
  void AC_F52_5_同時に届いても_一番進んだ位置が残る() throws Exception {
    Team team = team();
    long last = 0;
    for (int i = 0; i < 20; i++) {
      last = seq(team.owner(), posted(team.owner(), team.general(), "x"));
    }
    try (var pool = Executors.newFixedThreadPool(8)) {
      List<Future<Response>> sent = new ArrayList<>();
      for (long seq = last; seq > 0; seq--) {
        long position = seq;
        sent.add(pool.submit(() -> read(team.alice(), team.general(), position)));
      }
      for (Future<Response> response : sent) {
        assertThat(response.get().status()).isEqualTo(200);
      }
    }
    assertThat(positions(team.general(), team.alice())).containsExactly(0L, last, last);
  }
}
