package com.okimoto.chat.realtime;

import static org.assertj.core.api.Assertions.assertThat;

import com.okimoto.chat.support.StompTestClient;
import com.okimoto.chat.support.TestBrowser;
import com.okimoto.chat.support.TestBrowser.FilePart;
import com.okimoto.chat.support.TestBrowser.Response;
import com.okimoto.chat.support.TestWorkspaces;
import com.okimoto.chat.support.TwoServers;
import com.okimoto.chat.support.TwoServers.Server;
import java.time.Duration;
import java.util.Arrays;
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

/** 人・ワークスペース・チャンネルの変化が、別のサーバーにつながった人にも届く（docs/api.md 4.3、docs/test-plan.md 4.3・4.4） */
class MembershipDeliveryTest {

  /** 見られなくなったことが画面に届くまでの決まり（N-41・N-42） */
  private static final Duration ONE_SECOND = Duration.ofSeconds(1);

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
    String username = "e" + Long.toString(System.nanoTime(), 36) + NAMES.incrementAndGet();
    Response signup =
        browser.post("/api/auth/signup", Map.of("username", username, "password", "correct horse"));
    assertThat(signup.status()).isEqualTo(201);
    return browser;
  }

  private static long userId(TestBrowser browser) {
    return browser.get("/api/me").json().get("id").asLong();
  }

  private static StompTestClient connect(TestBrowser browser, Server server) throws Exception {
    String cookie = Objects.requireNonNull(browser.cookie("SESSION"));
    var client = StompTestClient.connect(StompTestClient.Connect.loggedIn(server.port(), cookie));
    client.subscribeEvents().awaitMessage("\"type\":\"ready\"");
    return client;
  }

  /** オーナーとメンバーのワークスペース */
  private record Team(long id, long general, TestBrowser owner, TestBrowser member) {
    String path() {
      return "/api/workspaces/" + id;
    }
  }

  private static Team team() {
    TestBrowser owner = signedUp();
    TestBrowser member = signedUp();
    JsonNode created = owner.post("/api/workspaces", Map.of("name", "開発")).json();
    long id = created.get("id").asLong();
    TestWorkspaces.join(owner, id, member);
    return new Team(id, created.get("generalChannelId").asLong(), owner, member);
  }

  private static long channel(Team team, String name, boolean isPrivate) {
    Response created =
        team.owner().post(team.path() + "/channels", Map.of("name", name, "isPrivate", isPrivate));
    assertThat(created.status()).isEqualTo(201);
    return created.json().get("conversationId").asLong();
  }

  private static void ok(Response response) {
    assertThat(response.status()).isIn(200, 204);
  }

  private static void post(TestBrowser browser, long conversation, String body) {
    Response response =
        browser.post(
            "/api/conversations/" + conversation + "/posts",
            Map.of("clientPostId", UUID.randomUUID().toString(), "body", body));
    assertThat(response.status()).isEqualTo(201);
  }

  private static String type(String type) {
    return "\"type\":\"" + type + "\"";
  }

  /** この種類の知らせを1秒以内に受け取り、その中身を返す */
  private static JsonNode received(StompTestClient client, String type) {
    client.awaitMessage(type(type), ONE_SECOND);
    return all(client, type).getFirst();
  }

  private static List<JsonNode> all(StompTestClient client, String type) {
    return client.messages().stream()
        .filter(m -> m.contains(type(type)))
        .map(m -> JSON.readTree(m).get("data"))
        .toList();
  }

  /** ここまでの知らせが配り終わるまで待つ。目印の投稿を、見ている人が必ず見られる会話に出す */
  private static void settle(TestBrowser writer, long conversation, StompTestClient... clients) {
    String mark = "mark-" + UUID.randomUUID();
    post(writer, conversation, mark);
    for (StompTestClient client : clients) {
      client.awaitMessage(mark);
    }
  }

  private static void assertRemoved(JsonNode data, String name, String reason, TestBrowser byWhom) {
    assertThat(data.get("name").asString()).isEqualTo(name);
    assertThat(data.get("reason").asString()).isEqualTo(reason);
    assertThat(data.get("byUserId").asLong()).isEqualTo(userId(byWhom));
  }

  @Test
  void AC_F15_2_AC_F15_3_キックされた人に1秒以内に理由が届き_そのあとは届かず_ほかのワークスペースの分は届き続ける() throws Exception {
    Team team = team();
    Team other = team();
    TestWorkspaces.join(other.owner(), other.id(), team.member());
    try (StompTestClient kicked = connect(team.member(), servers.second());
        StompTestClient owner = connect(team.owner(), servers.second())) {

      ok(team.owner().delete(team.path() + "/members/" + userId(team.member())));

      JsonNode data = received(kicked, "workspace.removed");
      assertThat(data.get("workspaceId").asLong()).isEqualTo(team.id());
      assertRemoved(data, "開発", "kicked", team.owner());
      assertThat(received(owner, "workspace.membersChanged").get("workspaceId").asLong())
          .isEqualTo(team.id());

      post(team.owner(), team.general(), "after-kick");
      settle(other.owner(), other.general(), kicked);
      assertThat(kicked.messages()).noneMatch(m -> m.contains("after-kick"));
      assertThat(all(kicked, "workspace.membersChanged")).isEmpty();
      assertThat(kicked.isOpen()).isTrue();
      assertThat(all(owner, "workspace.removed")).isEmpty();
      assertThat(team.member().get(team.path() + "/sidebar").status()).isEqualTo(404);
    }
  }

  @Test
  void AC_F16_4_退出すると_本人のほかの画面と_残った人に届く() throws Exception {
    Team team = team();
    try (StompTestClient left = connect(team.member(), servers.second());
        StompTestClient owner = connect(team.owner(), servers.second())) {

      ok(team.member().delete(team.path() + "/members/me"));

      assertRemoved(received(left, "workspace.removed"), "開発", "left", team.member());
      received(owner, "workspace.membersChanged");
    }
  }

  @Test
  void AC_F16_1_AC_F16_3_名前の変更と譲渡が_メンバーに届く() throws Exception {
    Team team = team();
    TestBrowser stranger = signedUp();
    try (StompTestClient member = connect(team.member(), servers.second());
        StompTestClient outsider = connect(stranger, servers.second())) {

      ok(team.owner().patch(team.path(), Map.of("name", "営業")));
      assertThat(received(member, "workspace.changed").get("workspaceId").asLong())
          .isEqualTo(team.id());

      ok(team.owner().put(team.path() + "/owner", Map.of("userId", userId(team.member()))));
      settle(team.owner(), team.general(), member);
      assertThat(all(member, "workspace.changed")).hasSize(2);
      assertThat(all(outsider, "workspace.changed")).isEmpty();
    }
  }

  @Test
  void AC_F16_2_ワークスペースが消えると_いた人の全員に1秒以内に届く() throws Exception {
    Team team = team();
    try (StompTestClient member = connect(team.member(), servers.second());
        StompTestClient owner = connect(team.owner(), servers.second())) {

      // 断られたら、何も知らせない
      assertThat(team.owner().post(team.path() + "/deletion", Map.of("name", "違う")).status())
          .isEqualTo(400);
      settle(team.owner(), team.general(), member);
      assertThat(all(member, "workspace.removed")).isEmpty();

      ok(team.owner().post(team.path() + "/deletion", Map.of("name", "開発")));

      for (StompTestClient client : List.of(member, owner)) {
        JsonNode data = received(client, "workspace.removed");
        assertThat(data.get("workspaceId").asLong()).isEqualTo(team.id());
        assertRemoved(data, "開発", "deleted", team.owner());
      }
    }
  }

  @Test
  void AC_F12_1_参加すると_いる人のメンバー一覧が変わったことと_本人に会話が増えたことが届く() throws Exception {
    Team team = team();
    TestBrowser joiner = signedUp();
    try (StompTestClient member = connect(team.member(), servers.second());
        StompTestClient joined = connect(joiner, servers.second())) {

      TestWorkspaces.join(team.owner(), team.id(), joiner);

      assertThat(received(member, "workspace.membersChanged").get("workspaceId").asLong())
          .isEqualTo(team.id());
      JsonNode added = received(joined, "conversation.added");
      assertThat(added.get("workspaceId").asLong()).isEqualTo(team.id());
      assertThat(added.get("conversationId").asLong()).isEqualTo(team.general());
    }
  }

  @Test
  void AC_F20_1_AC_F21_1_AC_F25_1_パブリックの作成と編集と削除は_参加していない人の一覧にも届き_プライベートのものは届かない()
      throws Exception {
    Team team = team();
    try (StompTestClient member = connect(team.member(), servers.second());
        StompTestClient owner = connect(team.owner(), servers.second())) {

      long secret = channel(team, "secret", true);
      ok(team.owner().patch("/api/channels/" + secret, Map.of("name", "top-secret")));
      ok(team.owner().delete("/api/channels/" + secret));
      settle(team.owner(), team.general(), member, owner);
      // 参加していない人に、プライベートの変化を感づかせない
      assertThat(member.messages())
          .noneMatch(m -> m.contains("workspace.") || m.contains("conversation."));
      // 参加している本人の、ほかの画面には届く
      assertThat(all(owner, "conversation.added")).hasSize(1);
      assertThat(all(owner, "conversation.changed")).hasSize(1);
      assertRemoved(received(owner, "conversation.removed"), "top-secret", "deleted", team.owner());

      long open = channel(team, "open", false);
      ok(team.owner().patch("/api/channels/" + open, Map.of("description", "だれでも")));
      ok(team.owner().delete("/api/channels/" + open));
      settle(team.owner(), team.general(), member);
      assertThat(all(member, "workspace.channelsChanged")).hasSize(3);
      assertThat(all(member, "conversation.removed")).isEmpty();
    }
  }

  @Test
  void AC_F21_1_プライベートを削除すると_参加していた人に1秒以内に理由が届く() throws Exception {
    Team team = team();
    long secret = channel(team, "secret", true);
    Map<String, Object> invited = Map.of("userIds", List.of(userId(team.member())));
    ok(team.owner().post("/api/channels/" + secret + "/members", invited));
    try (StompTestClient guest = connect(team.member(), servers.second())) {

      ok(team.owner().delete("/api/channels/" + secret));

      JsonNode removed = received(guest, "conversation.removed");
      assertThat(removed.get("conversationId").asLong()).isEqualTo(secret);
      assertRemoved(removed, "secret", "deleted", team.owner());
    }
  }

  @Test
  void AC_F24_1_AC_F24_2_公開の切替は_参加していない人にも1秒以内に届く() throws Exception {
    Team team = team();
    long id = channel(team, "design", false);
    try (StompTestClient member = connect(team.member(), servers.second())) {

      ok(team.owner().put("/api/channels/" + id + "/visibility", Map.of("isPrivate", true)));
      assertThat(received(member, "workspace.channelsChanged").get("workspaceId").asLong())
          .isEqualTo(team.id());
      assertThat(all(member, "conversation.changed")).isEmpty();

      ok(team.owner().put("/api/channels/" + id + "/visibility", Map.of("isPrivate", false)));
      settle(team.owner(), team.general(), member);
      assertThat(all(member, "workspace.channelsChanged")).hasSize(2);
    }
  }

  @Test
  void AC_F23_1_AC_F27_3_招待された人と外された人に1秒以内に届き_外されたあとの投稿は届かない() throws Exception {
    Team team = team();
    long secret = channel(team, "secret", true);
    long member = userId(team.member());
    try (StompTestClient guest = connect(team.member(), servers.second());
        StompTestClient owner = connect(team.owner(), servers.second())) {

      ok(
          team.owner()
              .post("/api/channels/" + secret + "/members", Map.of("userIds", List.of(member))));
      JsonNode added = received(guest, "conversation.added");
      assertThat(added.get("workspaceId").asLong()).isEqualTo(team.id());
      assertThat(added.get("conversationId").asLong()).isEqualTo(secret);
      assertThat(received(owner, "conversation.changed").get("conversationId").asLong())
          .isEqualTo(secret);

      ok(team.owner().delete("/api/channels/" + secret + "/members/" + member));
      JsonNode removed = received(guest, "conversation.removed");
      assertThat(removed.get("workspaceId").asLong()).isEqualTo(team.id());
      assertThat(removed.get("conversationId").asLong()).isEqualTo(secret);
      assertRemoved(removed, "secret", "removed", team.owner());

      post(team.owner(), secret, "after-remove");
      settle(team.owner(), team.general(), guest, owner);
      assertThat(guest.messages()).noneMatch(m -> m.contains("after-remove"));
      assertThat(all(owner, "conversation.changed")).hasSize(2);
      assertThat(all(owner, "conversation.removed")).isEmpty();
      assertThat(all(guest, "workspace.channelsChanged")).isEmpty();
    }
  }

  @Test
  void AC_F22_2_AC_F22_3_パブリックへの参加と退出は_本人のほかの画面と_参加者と_一覧を見ている人に届く() throws Exception {
    Team team = team();
    TestBrowser third = signedUp();
    TestWorkspaces.join(team.owner(), team.id(), third);
    long open = channel(team, "open", false);
    try (StompTestClient self = connect(team.member(), servers.second());
        StompTestClient owner = connect(team.owner(), servers.second());
        StompTestClient watcher = connect(third, servers.second())) {

      ok(team.member().post("/api/channels/" + open + "/join"));
      assertThat(received(self, "conversation.added").get("conversationId").asLong())
          .isEqualTo(open);
      ok(team.member().delete("/api/channels/" + open + "/members/me"));
      assertRemoved(received(self, "conversation.removed"), "open", "left", team.member());

      settle(team.owner(), team.general(), owner, watcher);
      assertThat(all(owner, "conversation.changed")).hasSize(2);
      assertThat(all(watcher, "workspace.channelsChanged")).hasSize(2);
      assertThat(all(watcher, "conversation.changed")).isEmpty();
    }
  }

  @Test
  void AC_F03_1_プロフィールとアバターの変化は_同じワークスペースの人と本人に_REST_と同じ形で届き_ほかの人には届かない() throws Exception {
    Team team = team();
    TestBrowser stranger = signedUp();
    long id = userId(team.member());
    try (StompTestClient owner = connect(team.owner(), servers.second());
        StompTestClient self = connect(team.member(), servers.second());
        StompTestClient outsider = connect(stranger, servers.second())) {

      ok(team.member().patch("/api/me", Map.of("displayName", "あたらしい名前")));
      byte[] png = {(byte) 0x89, 'P', 'N', 'G', 0x0D, 0x0A, 0x1A, 0x0A};
      ok(
          team.member()
              .putFile(
                  "/api/me/avatar",
                  "file",
                  new FilePart("me.png", "image/png", Arrays.copyOf(png, 100))));
      String avatarUrl = team.member().get("/api/me").json().get("avatarUrl").asString();
      ok(team.member().delete("/api/me/avatar"));
      settle(team.owner(), team.general(), owner, self);

      for (StompTestClient client : List.of(owner, self)) {
        List<JsonNode> events = all(client, "user.changed");
        assertThat(events).hasSize(3);
        assertThat(events).allMatch(e -> e.get("userId").asLong() == id);
        JsonNode first = events.getFirst().get("user");
        assertThat(first.get("displayName").asString()).isEqualTo("あたらしい名前");
        assertThat(first.get("avatarUrl").isNull()).isTrue();
        assertThat(first.get("deleted").asBoolean()).isFalse();
        assertThat(events.get(1).get("user").get("avatarUrl").asString()).isEqualTo(avatarUrl);
        assertThat(events.get(2).get("user").get("avatarUrl").isNull()).isTrue();
      }
      assertThat(all(outsider, "user.changed")).isEmpty();
    }
  }

  @Test
  void AC_F04_5_退会すると_同じワークスペースの人に_退会したユーザーとして届き_メンバーの一覧も変わる() throws Exception {
    Team team = team();
    long id = userId(team.member());
    try (StompTestClient owner = connect(team.owner(), servers.second())) {

      ok(team.member().post("/api/me/withdrawal", Map.of("password", "correct horse")));

      JsonNode data = received(owner, "user.changed");
      assertThat(data.get("userId").asLong()).isEqualTo(id);
      assertThat(data.get("user").get("displayName").asString()).isEqualTo("退会したユーザー");
      assertThat(data.get("user").get("deleted").asBoolean()).isTrue();
      assertThat(received(owner, "workspace.membersChanged").get("workspaceId").asLong())
          .isEqualTo(team.id());
    }
  }
}
