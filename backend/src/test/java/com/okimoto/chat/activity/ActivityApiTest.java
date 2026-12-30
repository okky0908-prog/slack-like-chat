package com.okimoto.chat.activity;

import static org.assertj.core.api.Assertions.assertThat;

import com.okimoto.chat.support.TestBrowser;
import com.okimoto.chat.support.TestBrowser.Response;
import com.okimoto.chat.support.TestWorkspaces;
import com.okimoto.chat.support.TestcontainersConfiguration;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicLong;
import org.jooq.DSLContext;
import org.jspecify.annotations.Nullable;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.SpringBootTest.WebEnvironment;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.context.annotation.Import;
import org.springframework.test.context.ActiveProfiles;
import tools.jackson.databind.JsonNode;

/** メンションと返信の通知・一覧、スレッドの既読、ミュート（docs/api.md 2.6、docs/features.md F-51・F-53〜F-55） */
@Import(TestcontainersConfiguration.class)
@SpringBootTest(webEnvironment = WebEnvironment.RANDOM_PORT)
@ActiveProfiles("test")
class ActivityApiTest {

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

  /** 「メンションと返信」の未読の数 */
  private static int total(Person person, Team team) {
    return sidebar(person, team.workspace()).get("activityUnreadCount").asInt();
  }

  /** チャンネルの本体での、未読のメンションの数 */
  private static int mentions(Person person, Team team, long channel) {
    for (JsonNode c : sidebar(person, team.workspace()).get("channels")) {
      if (c.get("conversationId").asLong() == channel) {
        return c.get("mentionCount").asInt();
      }
    }
    throw new AssertionError("サイドバーにない");
  }

  private static JsonNode activity(Person person, Team team) {
    return activity(person, team, "");
  }

  private static JsonNode activity(Person person, Team team, String query) {
    return person.browser().get("/api/workspaces/" + team.workspace() + "/activity" + query).json();
  }

  /** 一覧を「種類:投稿の ID」の形で返す。未読なら * を付ける */
  private static List<String> items(Person person, Team team) {
    List<String> found = new ArrayList<>();
    for (JsonNode item : activity(person, team).get("items")) {
      found.add(
          item.get("kind").asString()
              + ":"
              + item.get("post").get("id").asLong()
              + (item.get("isUnread").asBoolean() ? "*" : ""));
    }
    return found;
  }

  private static String at(Person person) {
    return "@" + person.browser().get("/api/me").json().get("username").asString();
  }

  private static void edit(Person person, long post, String body) {
    assertThat(person.browser().patch("/api/posts/" + post, Map.of("body", body)).status())
        .isEqualTo(200);
  }

  private static Response threadRead(Person person, long root, long seq) {
    return person.browser().put("/api/posts/" + root + "/thread-read", Map.of("seq", seq));
  }

  private static Response mute(Person person, long channel, boolean isMuted) {
    return person.browser().put("/api/channels/" + channel + "/mute", Map.of("isMuted", isMuted));
  }

  @Test
  void AC_F51_1_AC_F51_2_AC_F51_3_チャンネルのメンションは相手にだけ数え_読むと減り_ここから未読で戻る() {
    Team team = team();
    long post = posted(team.owner(), team.general(), at(team.alice()) + " お願いします");
    posted(team.alice(), team.general(), "自分へ " + at(team.alice()));

    assertThat(mentions(team.alice(), team, team.general())).isEqualTo(1);
    assertThat(total(team.alice(), team)).isEqualTo(1);
    assertThat(items(team.alice(), team)).containsExactly("mention:" + post + "*");
    assertThat(total(team.bob(), team)).isZero();
    assertThat(total(team.owner(), team)).isZero();

    // 手前までしか読んでいなければ、減らない
    long seq = seq(team.owner(), post);
    read(team.alice(), team.general(), seq - 1);
    assertThat(total(team.alice(), team)).isEqualTo(1);
    read(team.alice(), team.general(), seq);
    assertThat(mentions(team.alice(), team, team.general())).isZero();
    assertThat(total(team.alice(), team)).isZero();
    assertThat(items(team.alice(), team)).containsExactly("mention:" + post);

    unreadFrom(team.alice(), team.general(), post);
    assertThat(mentions(team.alice(), team, team.general())).isEqualTo(1);
    assertThat(total(team.alice(), team)).isEqualTo(1);
  }

  @Test
  void AC_F51_1_AC_F54_3_DMの本体のメンションは知らせず_DMのスレッドのメンションは1件だけ知らせる() {
    Team team = team();
    long dm = dm(team, team.owner(), team.alice());
    long root = posted(team.alice(), dm, "元の投稿");
    posted(team.owner(), dm, at(team.alice()));
    assertThat(items(team.alice(), team)).isEmpty();
    assertThat(dmUnread(team.alice(), team)).isEqualTo(1);

    // 始めたスレッドの返信に、自分へのメンションがある
    long reply = posted(team.owner(), dm, at(team.alice()), root);
    assertThat(items(team.alice(), team)).containsExactly("mention:" + reply + "*");
    assertThat(total(team.alice(), team)).isEqualTo(1);
    assertThat(dmUnread(team.alice(), team)).isEqualTo(1);
  }

  @Test
  void AC_F53_1_AC_F53_2_AC_F53_3_返信は_始めた人と_返信したことのある人の_そのあとの分だけを知らせる() {
    Team team = team();
    long root = posted(team.alice(), team.general(), "元の投稿");
    long one = posted(team.owner(), team.general(), "1", root);
    assertThat(items(team.alice(), team)).containsExactly("reply:" + one + "*");
    // 読んだだけの人には知らせない
    assertThat(threadRead(team.bob(), root, seq(team.owner(), one)).status()).isEqualTo(204);
    long two = posted(team.owner(), team.general(), "2", root);
    assertThat(items(team.bob(), team)).isEmpty();
    // 自分の返信は知らせない
    assertThat(items(team.owner(), team)).isEmpty();

    // 初めて返信したあとは、それより後だけを知らせる
    long bobs = posted(team.bob(), team.general(), "3", root);
    assertThat(items(team.bob(), team)).isEmpty();
    long four = posted(team.alice(), team.general(), "4", root);
    assertThat(items(team.bob(), team)).containsExactly("reply:" + four + "*");
    assertThat(items(team.owner(), team))
        .containsExactly("reply:" + four + "*", "reply:" + bobs + "*");
    assertThat(items(team.alice(), team))
        .containsExactly("reply:" + bobs + "*", "reply:" + two + "*", "reply:" + one + "*");
    // 本体の未読のメンションには数えない
    assertThat(mentions(team.alice(), team, team.general())).isZero();

    // スレッドを途中まで読む
    threadRead(team.alice(), root, seq(team.owner(), two));
    assertThat(total(team.alice(), team)).isEqualTo(1);
    // 本体を最後まで読んでも、スレッドの分は残る
    read(team.alice(), team.general(), 1000);
    assertThat(total(team.alice(), team)).isEqualTo(1);
    threadRead(team.alice(), root, 1000);
    assertThat(total(team.alice(), team)).isZero();
    assertThat(total(team.owner(), team)).isEqualTo(2);
  }

  @Test
  void スレッドの一覧は_読んだ位置と未読の始まりを返し_位置は戻らない() {
    Team team = team();
    long root = posted(team.alice(), team.general(), "元の投稿");
    long one = seq(team.owner(), posted(team.owner(), team.general(), "1", root));
    long two = seq(team.owner(), posted(team.owner(), team.general(), "2", root));
    String path = "/api/posts/" + root + "/replies";

    JsonNode opened = team.alice().browser().get(path).json();
    assertThat(opened.get("readSeq").asLong()).isZero();
    assertThat(opened.get("firstUnreadSeq").asLong()).isEqualTo(one);
    // 関わっていない人には、未読の始まりはない
    assertThat(team.bob().browser().get(path).json().get("firstUnreadSeq").isNull()).isTrue();

    threadRead(team.alice(), root, one);
    assertThat(team.alice().browser().get(path).json().get("firstUnreadSeq").asLong())
        .isEqualTo(two);
    threadRead(team.alice(), root, 1000);
    threadRead(team.alice(), root, one);
    JsonNode read = team.alice().browser().get(path).json();
    // 会話の番号は超えない
    assertThat(read.get("readSeq").asLong()).isEqualTo(two);
    assertThat(read.get("firstUnreadSeq").isNull()).isTrue();
    // 0より前にもならない
    threadRead(team.bob(), root, -5);
    assertThat(team.bob().browser().get(path).json().get("readSeq").asLong()).isZero();
  }

  @Test
  void AC_F37_4_編集で足した人だけに知らせ_消すと一覧と数から消える() {
    Team team = team();
    long post = posted(team.owner(), team.general(), at(team.alice()));
    read(team.alice(), team.general(), 1000);
    read(team.bob(), team.general(), 1000);

    // もう読んだ投稿でも、足された人には知らせる。前からの人には、もう一度は知らせない
    edit(team.owner(), post, at(team.alice()) + " " + at(team.bob()));
    assertThat(items(team.alice(), team)).containsExactly("mention:" + post);
    assertThat(items(team.bob(), team)).containsExactly("mention:" + post + "*");
    assertThat(mentions(team.bob(), team, team.general())).isEqualTo(1);

    // 進めた範囲の外にあるので、表示したときに1件ずつ既読にする
    assertThat(team.bob().browser().put("/api/activity/" + post + "/read", Map.of()).status())
        .isEqualTo(204);
    assertThat(total(team.bob(), team)).isZero();
    // ない・自分のものでない通知でも、何も起きない
    assertThat(team.owner().browser().put("/api/activity/" + post + "/read", Map.of()).status())
        .isEqualTo(204);

    edit(team.owner(), post, "消しました " + at(team.bob()));
    assertThat(items(team.alice(), team)).isEmpty();
    assertThat(items(team.bob(), team)).containsExactly("mention:" + post);
  }

  @Test
  void AC_F37_4_返信のメンションを消すと_関わっている人には返信として残り_足すとまた知らせる() {
    Team team = team();
    long root = posted(team.alice(), team.general(), "元の投稿");
    long reply = posted(team.owner(), team.general(), at(team.alice()) + at(team.bob()), root);
    threadRead(team.alice(), root, 1000);

    edit(team.owner(), reply, "メンションなし");
    assertThat(items(team.alice(), team)).containsExactly("reply:" + reply);
    assertThat(items(team.bob(), team)).isEmpty();
    edit(team.owner(), reply, "また " + at(team.alice()));
    assertThat(items(team.alice(), team)).containsExactly("mention:" + reply + "*");
  }

  @Test
  void AC_F54_2_消えた投稿と_抜けたチャンネルの分は出ず_戻っても出ない() {
    Team team = team();
    long gone = posted(team.owner(), team.general(), at(team.alice()));
    long inDev = posted(team.owner(), team.dev(), at(team.alice()));
    assertThat(items(team.alice(), team))
        .containsExactly("mention:" + inDev + "*", "mention:" + gone + "*");

    team.owner().browser().delete("/api/posts/" + gone);
    assertThat(items(team.alice(), team)).containsExactly("mention:" + inDev + "*");
    team.alice().browser().delete("/api/channels/" + team.dev() + "/members/me");
    assertThat(items(team.alice(), team)).isEmpty();
    assertThat(total(team.alice(), team)).isZero();
    // 抜けている間の返信も知らせない
    long root = posted(team.owner(), team.dev(), "元の投稿");
    posted(team.owner(), team.dev(), at(team.alice()), root);
    team.alice().browser().post("/api/channels/" + team.dev() + "/join");
    assertThat(items(team.alice(), team)).isEmpty();
  }

  @Test
  void AC_F53_1_抜けた人が始めたスレッドの返信は_知らせない() {
    Team team = team();
    long root = posted(team.alice(), team.dev(), "元の投稿");
    team.alice().browser().delete("/api/channels/" + team.dev() + "/members/me");
    posted(team.owner(), team.dev(), "返信", root);
    team.alice().browser().post("/api/channels/" + team.dev() + "/join");
    assertThat(items(team.alice(), team)).isEmpty();
  }

  @Test
  void AC_F21_2_AC_C_2_消えたチャンネルの分は残らず_キックされた人のDMの分は見えない() {
    Team team = team();
    posted(team.owner(), team.dev(), at(team.alice()));
    team.owner().browser().delete("/api/channels/" + team.dev());
    assertThat(items(team.alice(), team)).isEmpty();
    assertThat(
            ((Number)
                    db.fetchValue(
                        "SELECT count(*) FROM activity_items WHERE conversation_id = ?",
                        team.dev()))
                .longValue())
        .isZero();

    long dm = dm(team, team.owner(), team.alice());
    long root = posted(team.alice(), dm, "元の投稿");
    long reply = posted(team.owner(), dm, "返信", root);
    team.owner()
        .browser()
        .delete("/api/workspaces/" + team.workspace() + "/members/" + team.alice().id());
    assertThat(
            team.alice()
                .browser()
                .get("/api/workspaces/" + team.workspace() + "/activity")
                .status())
        .isEqualTo(404);
    assertThat(threadRead(team.alice(), root, 1000).status()).isEqualTo(404);
    team.alice().browser().put("/api/activity/" + reply + "/read", Map.of());
    assertThat(db.fetchValue("SELECT read_at FROM activity_items WHERE post_id = ?", reply))
        .isNull();
  }

  @Test
  void スレッドの既読は_本体の投稿にだけ使え_番号がなければ400() {
    Team team = team();
    long root = posted(team.owner(), team.dev(), "元の投稿");
    long reply = posted(team.owner(), team.dev(), "返信", root);
    assertThat(threadRead(team.alice(), reply, 1).status()).isEqualTo(404);
    assertThat(threadRead(team.alice(), 999_999_999L, 1).status()).isEqualTo(404);
    assertThat(threadRead(team.bob(), root, 1).status()).isEqualTo(404);
    assertThat(team.alice().browser().put("/api/posts/" + root + "/thread-read", Map.of()).status())
        .isEqualTo(400);
  }

  @Test
  void AC_F54_1_一覧は新しい順に20件ずつで_投稿と人を返す() {
    Team team = team();
    String name = at(team.alice());
    List<Long> posts = new ArrayList<>();
    for (int i = 0; i < 21; i++) {
      posts.addFirst(posted(team.owner(), team.general(), i + " " + name));
    }

    JsonNode first = activity(team.alice(), team);
    assertThat(first.get("items").size()).isEqualTo(20);
    assertThat(first.get("hasMore").asBoolean()).isTrue();
    JsonNode top = first.get("items").get(0).get("post");
    assertThat(top.get("id").asLong()).isEqualTo(posts.getFirst());
    assertThat(top.get("conversationId").asLong()).isEqualTo(team.general());
    assertThat(first.get("users").has(String.valueOf(team.owner().id()))).isTrue();

    JsonNode rest = activity(team.alice(), team, "?olderThan=" + posts.get(19));
    assertThat(rest.get("items").size()).isEqualTo(1);
    assertThat(rest.get("items").get(0).get("post").get("id").asLong()).isEqualTo(posts.getLast());
    assertThat(rest.get("hasMore").asBoolean()).isFalse();
    // 開いただけでは、既読にしない
    assertThat(total(team.alice(), team)).isEqualTo(21);
  }

  @Test
  void AC_F54_1_ほかのワークスペースの分は_出ず数えない() {
    Team team = team();
    Team other = team();
    TestWorkspaces.join(other.owner().browser(), other.workspace(), team.alice().browser());
    posted(other.owner(), other.general(), at(team.alice()));

    assertThat(items(team.alice(), team)).isEmpty();
    assertThat(total(team.alice(), team)).isZero();
    assertThat(total(team.alice(), other)).isEqualTo(1);
  }

  @Test
  void AC_F55_1_AC_F55_2_AC_F55_3_ミュートは自分だけに効き_未読の印が付かず_メンションと返信は知らせる() {
    Team team = team();
    assertThat(mute(team.alice(), team.dev(), true).status()).isEqualTo(204);
    posted(team.owner(), team.dev(), "ふつうの投稿");

    JsonNode channel = sidebar(team.alice(), team.workspace()).get("channels").get(1);
    assertThat(channel.get("isMuted").asBoolean()).isTrue();
    assertThat(workspaceUnread(team.alice(), team.workspace())).isFalse();
    assertThat(
            sidebar(team.owner(), team.workspace())
                .get("channels")
                .get(1)
                .get("isMuted")
                .asBoolean())
        .isFalse();

    posted(team.owner(), team.dev(), at(team.alice()));
    assertThat(mentions(team.alice(), team, team.dev())).isEqualTo(1);
    assertThat(workspaceUnread(team.alice(), team.workspace())).isTrue();

    // スレッドの返信も知らせる
    long root = posted(team.alice(), team.dev(), "元の投稿");
    int before = total(team.alice(), team);
    long reply = posted(team.owner(), team.dev(), "返信", root);
    assertThat(items(team.alice(), team)).contains("reply:" + reply + "*");
    assertThat(total(team.alice(), team)).isEqualTo(before + 1);

    read(team.alice(), team.dev(), 1);
    unreadFrom(team.alice(), team.dev(), posted(team.owner(), team.dev(), "3"));
    assertThat(mute(team.alice(), team.dev(), false).status()).isEqualTo(204);
    assertThat(workspaceUnread(team.alice(), team.workspace())).isTrue();
  }

  @Test
  void AC_F13_2_スレッドの返信の未読でも_ワークスペースの一覧に印が付く() {
    Team team = team();
    long root = posted(team.alice(), team.general(), "元の投稿");
    posted(team.owner(), team.general(), "返信", root);
    assertThat(workspaceUnread(team.alice(), team.workspace())).isTrue();
    threadRead(team.alice(), root, 1000);
    assertThat(workspaceUnread(team.alice(), team.workspace())).isFalse();
  }

  @Test
  void ミュートできるのは参加しているチャンネルだけで_DMや値のないものは断る() {
    Team team = team();
    assertThat(mute(team.bob(), team.dev(), true).status()).isEqualTo(404);
    assertThat(mute(team.alice(), dm(team, team.alice(), team.bob()), true).status())
        .isEqualTo(404);
    assertThat(
            team.alice().browser().put("/api/channels/" + team.dev() + "/mute", Map.of()).status())
        .isEqualTo(400);
  }

  @Test
  void 未読の数は_どちらも100で打ち切る() {
    Team team = team();
    long post = posted(team.owner(), team.general(), at(team.alice()));
    db.execute(
        "INSERT INTO posts (conversation_id, author_id, client_post_id, body, seq, change_seq)"
            + " SELECT ?, ?, gen_random_uuid(), 'x', n, n FROM generate_series(2, 101) n",
        team.general(),
        team.owner().id());
    db.execute(
        "INSERT INTO activity_items (user_id, post_id, workspace_id, conversation_id, kind)"
            + " SELECT ?, id, ?, conversation_id, 'mention' FROM posts"
            + " WHERE conversation_id = ? AND id <> ?",
        team.alice().id(),
        team.workspace(),
        team.general(),
        post);
    assertThat(mentions(team.alice(), team, team.general())).isEqualTo(100);
    assertThat(total(team.alice(), team)).isEqualTo(100);
  }
}
