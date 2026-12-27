package com.okimoto.chat.post;

import static org.assertj.core.api.Assertions.assertThat;

import com.okimoto.chat.support.StompTestClient;
import com.okimoto.chat.support.TestBrowser;
import com.okimoto.chat.support.TestBrowser.Response;
import com.okimoto.chat.support.TestWorkspaces;
import com.okimoto.chat.support.TwoServers;
import com.okimoto.chat.support.TwoServers.Server;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicLong;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/** 投稿が、別のサーバーにつながった参加者にも届く（docs/api.md 4.3 {@code post.changed}、docs/test-plan.md 4.2・4.3） */
class PostDeliveryTest {

  private static final AtomicLong NAMES = new AtomicLong();
  private static final JsonMapper JSON = JsonMapper.builder().build();
  private static TwoServers servers;

  @BeforeAll
  static void startServers() {
    servers = TwoServers.start();
  }

  @AfterAll
  static void stopServers() {
    servers.close();
  }

  private static TestBrowser signedUp() {
    var browser = new TestBrowser(servers.first().port());
    String username = "q" + Long.toString(System.nanoTime(), 36) + NAMES.incrementAndGet();
    Response signup =
        browser.post("/api/auth/signup", Map.of("username", username, "password", "correct horse"));
    assertThat(signup.status()).isEqualTo(201);
    return browser;
  }

  private static StompTestClient connect(TestBrowser browser, Server server) throws Exception {
    String cookie = Objects.requireNonNull(browser.cookie("SESSION"));
    var client = StompTestClient.connect(StompTestClient.Connect.loggedIn(server.port(), cookie));
    client.subscribeEvents().awaitMessage("\"type\":\"ready\"");
    return client;
  }

  private static JsonNode post(TestBrowser browser, long conversation, String body) {
    Response response =
        browser.post(
            "/api/conversations/" + conversation + "/posts",
            Map.of("clientPostId", UUID.randomUUID().toString(), "body", body));
    assertThat(response.status()).isEqualTo(201);
    return response.json();
  }

  @Test
  void AC_F30_1_投稿は別のサーバーにつながった参加者にも届き_参加していない人には届かない() throws Exception {
    TestBrowser owner = signedUp();
    TestBrowser member = signedUp();
    JsonNode workspace = owner.post("/api/workspaces", Map.of("name", "開発")).json();
    long general = workspace.get("generalChannelId").asLong();
    String channels = "/api/workspaces/" + workspace.get("id").asLong() + "/channels";
    TestWorkspaces.join(owner, workspace.get("id").asLong(), member);
    long open = owner.post(channels, Map.of("name", "open")).json().get("conversationId").asLong();
    try (StompTestClient sender = connect(owner, servers.first());
        StompTestClient other = connect(member, servers.second())) {

      post(owner, open, "open-post");
      JsonNode response = post(owner, general, "general-post");

      sender.awaitMessage("general-post");
      other.awaitMessage("general-post");
      // 書いた人の、ほかのタブにも届く
      assertThat(sender.messages()).anyMatch(m -> m.contains("open-post"));
      // 先に出した、参加していないパブリックの投稿は届いていない（AC-C-3）
      assertThat(other.messages()).noneMatch(m -> m.contains("open-post"));
      List<JsonNode> events =
          other.messages().stream()
              .filter(m -> m.contains("post.changed"))
              .map(JSON::readTree)
              .toList();
      assertThat(events).hasSize(1);
      JsonNode data = events.getFirst().get("data");
      assertThat(data.get("conversationId").asLong()).isEqualTo(general);
      assertThat(data.get("changeSeq").asLong()).isEqualTo(1);
      // 開いていないワークスペースの未読の印に使う（AC-F13-2）
      assertThat(data.get("workspaceId").asLong()).isEqualTo(workspace.get("id").asLong());
      // REST と同じ形で届く
      assertThat(data.get("post")).isEqualTo(response.get("post"));
      assertThat(data.get("users")).isEqualTo(response.get("users"));
    }
  }

  @Test
  void AC_F32_1_AC_F32_2_編集と削除も別のサーバーに届き_消えた投稿の本文は含まない() throws Exception {
    TestBrowser owner = signedUp();
    TestBrowser member = signedUp();
    JsonNode workspace = owner.post("/api/workspaces", Map.of("name", "開発")).json();
    long general = workspace.get("generalChannelId").asLong();
    TestWorkspaces.join(owner, workspace.get("id").asLong(), member);
    String path =
        "/api/posts/" + post(owner, general, "before-edit").get("post").get("id").asLong();
    try (StompTestClient other = connect(member, servers.second())) {

      JsonNode edited = owner.patch(path, Map.of("body", "after-edit")).json();
      other.awaitMessage("after-edit");
      JsonNode deleted = owner.delete(path).json();
      other.awaitMessage("\"changeSeq\":3");

      List<JsonNode> events =
          other.messages().stream()
              .filter(m -> m.contains("post.changed"))
              .map(m -> JSON.readTree(m).get("data"))
              .toList();
      assertThat(events).hasSize(2);
      assertThat(events.get(0).get("changeSeq").asLong()).isEqualTo(2);
      assertThat(events.get(0).get("post")).isEqualTo(edited.get("post"));
      assertThat(events.get(1).get("changeSeq").asLong()).isEqualTo(3);
      assertThat(events.get(1).get("post")).isEqualTo(deleted.get("post"));
      assertThat(events.get(1).toString()).doesNotContain("after-edit");
    }
  }

  @Test
  void AC_F33_1_返信と削除は_数の変わった元の投稿と一緒に_1つの知らせで別のサーバーに届く() throws Exception {
    TestBrowser owner = signedUp();
    TestBrowser member = signedUp();
    JsonNode workspace = owner.post("/api/workspaces", Map.of("name", "開発")).json();
    long general = workspace.get("generalChannelId").asLong();
    TestWorkspaces.join(owner, workspace.get("id").asLong(), member);
    long root = post(owner, general, "thread-root").get("post").get("id").asLong();
    try (StompTestClient other = connect(member, servers.second())) {

      JsonNode replied =
          owner
              .post(
                  "/api/conversations/" + general + "/posts",
                  Map.of(
                      "clientPostId",
                      UUID.randomUUID().toString(),
                      "body",
                      "thread-reply",
                      "parentId",
                      root))
              .json();
      other.awaitMessage("thread-reply");
      JsonNode deleted =
          owner.delete("/api/posts/" + replied.get("post").get("id").asLong()).json();
      other.awaitMessage("\"changeSeq\":3");

      List<JsonNode> events =
          other.messages().stream()
              .filter(m -> m.contains("post.changed"))
              .map(m -> JSON.readTree(m).get("data"))
              .toList();
      assertThat(events).hasSize(2);
      assertThat(events.get(0).get("post")).isEqualTo(replied.get("post"));
      assertThat(events.get(0).get("root")).isEqualTo(replied.get("root"));
      assertThat(events.get(0).get("root").get("replyCount").asInt()).isEqualTo(1);
      assertThat(events.get(1).get("post")).isEqualTo(deleted.get("post"));
      assertThat(events.get(1).get("root")).isEqualTo(deleted.get("root"));
      assertThat(events.get(1).get("root").get("replyCount").asInt()).isZero();
    }
  }

  @Test
  void AC_F52_1_AC_F52_4_読んだ位置は_同じ人の別の端末にだけ届き_変わらなければ届かない() throws Exception {
    TestBrowser owner = signedUp();
    TestBrowser member = signedUp();
    JsonNode workspace = owner.post("/api/workspaces", Map.of("name", "開発")).json();
    long general = workspace.get("generalChannelId").asLong();
    TestWorkspaces.join(owner, workspace.get("id").asLong(), member);
    long first = post(owner, general, "first").get("post").get("id").asLong();
    post(owner, general, "second");
    String path = "/api/conversations/" + general;
    try (StompTestClient device = connect(member, servers.second());
        StompTestClient writer = connect(owner, servers.second())) {

      assertThat(member.put(path + "/read", Map.of("seq", 2)).status()).isEqualTo(200);
      assertThat(member.put(path + "/read", Map.of("seq", 1)).status()).isEqualTo(200);
      assertThat(member.put(path + "/unread-from", Map.of("postId", first)).status())
          .isEqualTo(200);
      post(owner, general, "mark");
      device.awaitMessage("mark");
      writer.awaitMessage("mark");

      List<JsonNode> events =
          device.messages().stream()
              .filter(m -> m.contains("read.changed"))
              .map(m -> JSON.readTree(m).get("data"))
              .toList();
      assertThat(events).hasSize(2);
      JsonNode read = events.getFirst();
      assertThat(read.get("workspaceId").asLong()).isEqualTo(workspace.get("id").asLong());
      assertThat(read.get("conversationId").asLong()).isEqualTo(general);
      assertThat(read.get("readSeq").asLong()).isEqualTo(2);
      assertThat(read.get("lastSeq").asLong()).isEqualTo(2);
      assertThat(read.get("unreadCount").asInt()).isZero();
      assertThat(read.get("rewound").asBoolean()).isFalse();
      JsonNode back = events.getLast();
      assertThat(back.get("readSeq").asLong()).isZero();
      assertThat(back.get("unreadCount").asInt()).isEqualTo(2);
      assertThat(back.get("rewound").asBoolean()).isTrue();
      // 読んだことは、ほかの人には知らせない
      assertThat(writer.messages()).noneMatch(m -> m.contains("read.changed"));
    }
  }

  @Test
  void AC_F51_1_AC_F51_2_AC_F53_1_通知の数は_変わった本人にだけ別のサーバーから届く() throws Exception {
    TestBrowser owner = signedUp();
    TestBrowser member = signedUp();
    JsonNode workspace = owner.post("/api/workspaces", Map.of("name", "開発")).json();
    long id = workspace.get("id").asLong();
    long general = workspace.get("generalChannelId").asLong();
    TestWorkspaces.join(owner, id, member);
    String name = member.get("/api/me").json().get("username").asString();
    try (StompTestClient mentioned = connect(member, servers.second());
        StompTestClient writer = connect(owner, servers.second())) {

      long post = post(owner, general, "@" + name).get("post").get("id").asLong();
      member.put("/api/conversations/" + general + "/read", Map.of("seq", 1));
      owner.delete("/api/posts/" + post);
      // 通知のない投稿では届かない
      post(owner, general, "mark");
      mentioned.awaitMessage("mark");
      writer.awaitMessage("mark");

      List<JsonNode> events =
          mentioned.messages().stream()
              .filter(m -> m.contains("activity.changed"))
              .map(m -> JSON.readTree(m).get("data"))
              .toList();
      assertThat(events).hasSize(3);
      JsonNode first = events.getFirst();
      assertThat(first.get("workspaceId").asLong()).isEqualTo(id);
      assertThat(first.get("conversationId").asLong()).isEqualTo(general);
      assertThat(events.stream().map(e -> e.get("mentionCount").asInt())).containsExactly(1, 0, 0);
      assertThat(events.stream().map(e -> e.get("activityUnreadCount").asInt()))
          .containsExactly(1, 0, 0);
      assertThat(writer.messages()).noneMatch(m -> m.contains("activity.changed"));
    }
  }

  @Test
  void AC_F55_3_ミュートは_本人の別の端末にだけ届く() throws Exception {
    TestBrowser owner = signedUp();
    TestBrowser member = signedUp();
    JsonNode workspace = owner.post("/api/workspaces", Map.of("name", "開発")).json();
    long general = workspace.get("generalChannelId").asLong();
    TestWorkspaces.join(owner, workspace.get("id").asLong(), member);
    try (StompTestClient device = connect(member, servers.second());
        StompTestClient other = connect(owner, servers.second())) {

      member.put("/api/channels/" + general + "/mute", Map.of("isMuted", true));
      post(owner, general, "mark");
      device.awaitMessage("mark");
      other.awaitMessage("mark");

      assertThat(device.messages())
          .anyMatch(m -> m.contains("conversation.changed") && m.contains("" + general));
      assertThat(other.messages()).noneMatch(m -> m.contains("conversation.changed"));
    }
  }

  @Test
  void AC_F36_1_AC_F36_3_リアクションは別のサーバーに届き_変わらない操作では届かない() throws Exception {
    TestBrowser owner = signedUp();
    TestBrowser member = signedUp();
    JsonNode workspace = owner.post("/api/workspaces", Map.of("name", "開発")).json();
    long general = workspace.get("generalChannelId").asLong();
    TestWorkspaces.join(owner, workspace.get("id").asLong(), member);
    String heart =
        "/api/posts/"
            + post(owner, general, "react-to-me").get("post").get("id").asLong()
            + "/reactions/heart";
    try (StompTestClient other = connect(member, servers.second())) {

      JsonNode added = owner.put(heart, Map.of()).json();
      other.awaitMessage("\"changeSeq\":2");
      owner.put(heart, Map.of());
      JsonNode removed = owner.delete(heart).json();
      other.awaitMessage("\"changeSeq\":3");

      List<JsonNode> events =
          other.messages().stream()
              .filter(m -> m.contains("post.changed"))
              .map(m -> JSON.readTree(m).get("data"))
              .toList();
      assertThat(events).hasSize(2);
      assertThat(events.get(0).get("post")).isEqualTo(added.get("post"));
      assertThat(events.get(0).get("post").get("reactions")).hasSize(1);
      assertThat(events.get(1).get("post")).isEqualTo(removed.get("post"));
      assertThat(events.get(1).get("post").get("reactions")).isEmpty();
    }
  }

  @Test
  void AC_F31_1_DMの最初の投稿で_2人だけに会話が増えたことを知らせ_2件目では知らせない() throws Exception {
    TestBrowser owner = signedUp();
    TestBrowser alice = signedUp();
    TestBrowser bob = signedUp();
    long id = owner.post("/api/workspaces", Map.of("name", "開発")).json().get("id").asLong();
    TestWorkspaces.join(owner, id, alice);
    TestWorkspaces.join(owner, id, bob);
    long dm = TestWorkspaces.openDm(alice, id, bob);
    try (StompTestClient sender = connect(alice, servers.first());
        StompTestClient partner = connect(bob, servers.second());
        StompTestClient outsider = connect(owner, servers.second())) {

      post(alice, dm, "first-dm");
      post(alice, dm, "second-dm");

      for (StompTestClient client : List.of(sender, partner)) {
        client.awaitMessage("second-dm");
        List<JsonNode> added =
            client.messages().stream()
                .filter(m -> m.contains("conversation.added"))
                .map(m -> JSON.readTree(m).get("data"))
                .toList();
        assertThat(added).hasSize(1);
        assertThat(added.getFirst().get("workspaceId").asLong()).isEqualTo(id);
        assertThat(added.getFirst().get("conversationId").asLong()).isEqualTo(dm);
      }
      assertThat(outsider.messages()).noneMatch(m -> m.contains("-dm") || m.contains("added"));
    }
  }
}
