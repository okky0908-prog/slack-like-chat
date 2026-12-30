package com.okimoto.chat.read;

import static org.assertj.core.api.Assertions.assertThat;

import com.okimoto.chat.read.repository.ReadRepository;
import com.okimoto.chat.support.TestBrowser;
import com.okimoto.chat.support.TestBrowser.Response;
import com.okimoto.chat.support.TestWorkspaces;
import com.okimoto.chat.support.TestcontainersConfiguration;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicLong;
import org.jspecify.annotations.Nullable;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.SpringBootTest.WebEnvironment;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.context.annotation.Import;
import org.springframework.test.context.ActiveProfiles;
import tools.jackson.databind.JsonNode;

/** 相手の既読（docs/api.md 2.4・2.6、docs/features.md F-62） */
@Import(TestcontainersConfiguration.class)
@SpringBootTest(webEnvironment = WebEnvironment.RANDOM_PORT)
@ActiveProfiles("test")
class ReadCountApiTest {

  private static final AtomicLong NAMES = new AtomicLong();

  @LocalServerPort private int port;
  @Autowired private ReadRepository reads;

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

  private static Response readThread(Person person, long root, long seq) {
    return person.browser().put("/api/posts/" + root + "/thread-read", Map.of("seq", seq));
  }

  private static JsonNode list(Person person, long conversation) {
    return person.browser().get("/api/conversations/" + conversation + "/posts").json();
  }

  private static JsonNode replies(Person person, long root) {
    return person.browser().get("/api/posts/" + root + "/replies").json();
  }

  /** 応答に入っている、この投稿の既読の数。入っていなければ 0 */
  private static int count(JsonNode response, long post) {
    return response.get("readCounts").path(Long.toString(post)).asInt(0);
  }

  private static Response readers(Person person, long post) {
    return person.browser().get("/api/posts/" + post + "/readers");
  }

  private static long[] readerIds(Person person, long post) {
    Response response = readers(person, post);
    assertThat(response.status()).isEqualTo(200);
    return response.json().get("userIds").valueStream().mapToLong(JsonNode::asLong).toArray();
  }

  @Test
  void AC_F62_1_AC_F62_2_AC_F62_5_読んだ人の数と名前が合い_自分は数えず_ここから未読にしても消えない() {
    Team team = team();
    long first = posted(team.owner(), team.general(), "1");
    long second = posted(team.owner(), team.general(), "2");
    long seq = seq(team.owner(), first);
    assertThat(list(team.owner(), team.general()).get("readCounts").size()).isZero();

    read(team.owner(), team.general(), seq + 1);
    read(team.alice(), team.general(), seq + 1);
    read(team.bob(), team.general(), seq);

    JsonNode listed = list(team.owner(), team.general());
    assertThat(count(listed, first)).isEqualTo(2);
    assertThat(count(listed, second)).isEqualTo(1);
    assertThat(readerIds(team.owner(), first)).containsExactly(team.alice().id(), team.bob().id());
    assertThat(readerIds(team.owner(), second)).containsExactly(team.alice().id());
    assertThat(
            readers(team.owner(), second)
                .json()
                .get("users")
                .get(Long.toString(team.alice().id()))
                .get("displayName")
                .asString())
        .startsWith("s");

    team.alice()
        .browser()
        .put("/api/conversations/" + team.general() + "/unread-from", Map.of("postId", first));

    assertThat(count(list(team.owner(), team.general()), second)).isEqualTo(1);
    assertThat(readerIds(team.owner(), second)).containsExactly(team.alice().id());
  }

  @Test
  void AC_F62_3_他人の投稿の既読は_数も一覧も返さない() {
    Team team = team();
    long post = posted(team.owner(), team.dev(), "x");
    long reply = posted(team.owner(), team.dev(), "y", post);
    long seq = seq(team.owner(), reply);
    read(team.alice(), team.dev(), seq);
    readThread(team.alice(), post, seq);

    assertThat(list(team.alice(), team.dev()).get("readCounts").size()).isZero();
    assertThat(replies(team.alice(), post).get("readCounts").size()).isZero();
    assertThat(
            team.alice()
                .browser()
                .get("/api/conversations/" + team.dev() + "/changes?since=0")
                .json()
                .get("readCounts")
                .size())
        .isZero();
    assertThat(readers(team.alice(), post).status()).isEqualTo(403);
    // 参加していない人には、あることも知らせない
    assertThat(readers(team.bob(), post).status()).isEqualTo(404);
    assertThat(readers(team.owner(), 0).status()).isEqualTo(404);
    team.owner().browser().delete("/api/posts/" + reply);
    assertThat(readers(team.owner(), reply).status()).isEqualTo(404);
  }

  @Test
  void AC_F62_4_投稿のあとに参加した人と_いなくなった人は数えない() {
    Team team = team();
    long post = posted(team.owner(), team.dev(), "x");
    long seq = seq(team.owner(), post);
    team.bob().browser().post("/api/channels/" + team.dev() + "/join");
    read(team.alice(), team.dev(), seq);
    read(team.bob(), team.dev(), seq);
    assertThat(readerIds(team.owner(), post)).containsExactly(team.alice().id());
    assertThat(count(list(team.owner(), team.dev()), post)).isEqualTo(1);

    long later = posted(team.owner(), team.dev(), "y");
    read(team.bob(), team.dev(), seq(team.owner(), later));
    assertThat(readerIds(team.owner(), later)).containsExactly(team.bob().id());

    team.alice().browser().delete("/api/channels/" + team.dev() + "/members/me");
    assertThat(count(list(team.owner(), team.dev()), post)).isZero();
    team.owner()
        .browser()
        .delete("/api/workspaces/" + team.workspace() + "/members/" + team.bob().id());
    assertThat(readerIds(team.owner(), later)).isEmpty();
  }

  @Test
  void AC_F62_4_DM_の相手がワークスペースからいなくなると_数えない() {
    // DM の参加の行は、キックしても残る
    Team team = team();
    long dm =
        team.owner()
            .browser()
            .post(
                "/api/workspaces/" + team.workspace() + "/dms", Map.of("userId", team.alice().id()))
            .json()
            .get("conversationId")
            .asLong();
    long post = posted(team.owner(), dm, "x");
    read(team.alice(), dm, seq(team.owner(), post));
    assertThat(count(list(team.owner(), dm), post)).isEqualTo(1);

    team.owner()
        .browser()
        .delete("/api/workspaces/" + team.workspace() + "/members/" + team.alice().id());

    assertThat(count(list(team.owner(), dm), post)).isZero();
    assertThat(readerIds(team.owner(), post)).isEmpty();
  }

  @Test
  void AC_F62_6_返信は_スレッドを開いて読んだ人だけを数え_差分でも返す() {
    Team team = team();
    long root = posted(team.owner(), team.general(), "x");
    long reply = posted(team.owner(), team.general(), "y", root);
    long seq = seq(team.owner(), reply);

    read(team.alice(), team.general(), seq);
    JsonNode thread = replies(team.owner(), root);
    assertThat(count(thread, root)).isEqualTo(1);
    assertThat(count(thread, reply)).isZero();
    assertThat(readerIds(team.owner(), reply)).isEmpty();

    readThread(team.bob(), root, seq);
    thread = replies(team.owner(), root);
    assertThat(count(thread, root)).isEqualTo(1);
    assertThat(count(thread, reply)).isEqualTo(1);
    assertThat(readerIds(team.owner(), reply)).containsExactly(team.bob().id());

    // 投稿が変わっていなくても、切れている間に付いた既読を返す
    JsonNode changes =
        team.owner()
            .browser()
            .get("/api/conversations/" + team.general() + "/changes?since=" + seq)
            .json();
    assertThat(changes.get("posts").size()).isZero();
    assertThat(count(changes, root)).isEqualTo(1);
    assertThat(count(changes, reply)).isEqualTo(1);
  }

  @Test
  void もう読んだ所は_数え直しの範囲に入れない() {
    Team team = team();
    long post = posted(team.owner(), team.general(), "x");
    long seq = seq(team.owner(), post);
    long general = team.general();
    long alice = team.alice().id();
    assertThat(reads.read(general, alice, seq).orElseThrow().before()).isLessThan(seq);

    assertThat(reads.read(general, alice, seq).orElseThrow().before()).isEqualTo(seq);
    // 未読に戻しても、一番進んだ位置は変わらない
    reads.unreadFrom(general, alice, post);
    assertThat(reads.read(general, alice, seq).orElseThrow().before()).isEqualTo(seq);
  }
}
