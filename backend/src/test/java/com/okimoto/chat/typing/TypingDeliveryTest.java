package com.okimoto.chat.typing;

import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;

import com.okimoto.chat.realtime.redis.EventPublisher;
import com.okimoto.chat.support.StompTestClient;
import com.okimoto.chat.support.TestBrowser;
import com.okimoto.chat.support.TestWorkspaces;
import com.okimoto.chat.support.TwoServers;
import com.okimoto.chat.support.TwoServers.Server;
import java.util.HashMap;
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

/** 入力中（docs/features.md F-61、docs/api.md 4.2・4.3） */
class TypingDeliveryTest {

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
    String username = "i" + Long.toString(System.nanoTime(), 36) + NAMES.incrementAndGet();
    assertThat(
            browser
                .post("/api/auth/signup", Map.of("username", username, "password", "correct horse"))
                .status())
        .isEqualTo(201);
    return browser;
  }

  private static long id(TestBrowser browser) {
    return browser.get("/api/me").json().get("id").asLong();
  }

  private static StompTestClient connect(TestBrowser browser, Server server) throws Exception {
    String cookie = Objects.requireNonNull(browser.cookie("SESSION"));
    var client = StompTestClient.connect(StompTestClient.Connect.loggedIn(server.port(), cookie));
    client.subscribeEvents().awaitMessage("\"type\":\"ready\"");
    return client;
  }

  /** 先に出した知らせが、どの接続にも届き終わるのを待つ */
  private static void probe(List<TestBrowser> people, StompTestClient... clients) {
    String marker = "probe" + NAMES.incrementAndGet();
    servers
        .first()
        .bean(EventPublisher.class)
        .publish(
            people.stream().map(TypingDeliveryTest::id).toList(),
            "test.probe",
            Map.of("m", marker));
    for (StompTestClient client : clients) {
      client.awaitMessage(marker);
    }
  }

  /** 届いた、この種類の知らせの中身 */
  private static List<JsonNode> events(StompTestClient client, String type) {
    return client.messages().stream()
        .map(JSON::readTree)
        .filter(m -> type.equals(m.get("type").asString()))
        .map(m -> m.get("data"))
        .toList();
  }

  private static void type(StompTestClient client, String json) {
    client.send("/app/typing", json);
  }

  private static String at(long conversationId) {
    return "{\"conversationId\":" + conversationId + "}";
  }

  private static String at(long conversationId, long rootPostId) {
    return "{\"conversationId\":" + conversationId + ",\"rootPostId\":" + rootPostId + "}";
  }

  private static long post(TestBrowser browser, long conversationId) {
    return send(browser, conversationId, Map.of("body", "x"));
  }

  private static long reply(TestBrowser browser, long conversationId, long parentId) {
    return send(browser, conversationId, Map.of("body", "x", "parentId", parentId));
  }

  private static long send(TestBrowser browser, long conversationId, Map<String, Object> post) {
    var body = new HashMap<>(post);
    body.put("clientPostId", UUID.randomUUID().toString());
    return browser
        .post("/api/conversations/" + conversationId + "/posts", body)
        .json()
        .get("post")
        .get("id")
        .asLong();
  }

  @Test
  void AC_F61_1_AC_F61_3_AC_F61_4_入力中は別のサーバーの参加者に届き_続けて送っても3秒に1回だけで_スレッドの場所も分かる() throws Exception {
    TestBrowser owner = signedUp();
    TestBrowser member = signedUp();
    JsonNode workspace = owner.post("/api/workspaces", Map.of("name", "開発")).json();
    long general = workspace.get("generalChannelId").asLong();
    TestWorkspaces.join(owner, workspace.get("id").asLong(), member);
    long root = post(owner, general);
    try (StompTestClient sender = connect(owner, servers.first());
        StompTestClient thread = connect(owner, servers.first());
        StompTestClient other = connect(member, servers.second())) {
      type(sender, at(general));
      type(sender, at(general));
      type(sender, at(general));
      other.awaitMessage("\"type\":\"typing\"");
      type(thread, at(general, root));
      other.awaitMessage("rootPostId");
      probe(List.of(member), other);

      List<JsonNode> typing = events(other, "typing");
      assertThat(typing).hasSize(2);
      assertThat(typing).allMatch(e -> e.get("conversationId").asLong() == general);
      assertThat(typing).allMatch(e -> e.get("userId").asLong() == id(owner));
      assertThat(typing.getFirst().get("user").get("displayName").asString()).startsWith("i");
      assertThat(typing.getFirst().has("rootPostId")).isFalse();
      assertThat(typing.getLast().get("rootPostId").asLong()).isEqualTo(root);
    }
  }

  @Test
  void AC_F61_4_AC_C_2_参加していない場所や_ない場所_ほかの会話のスレッドには送れず_形の違うものは捨てて切らない() throws Exception {
    TestBrowser owner = signedUp();
    TestBrowser member = signedUp();
    TestBrowser stranger = signedUp();
    JsonNode workspace = owner.post("/api/workspaces", Map.of("name", "開発")).json();
    long general = workspace.get("generalChannelId").asLong();
    long id = workspace.get("id").asLong();
    TestWorkspaces.join(owner, id, member);
    long open =
        owner
            .post("/api/workspaces/" + id + "/channels", Map.of("name", "open"))
            .json()
            .get("conversationId")
            .asLong();
    long elsewhere = post(owner, open);
    long reply = reply(owner, general, post(owner, general));
    try (StompTestClient watcher = connect(owner, servers.first())) {
      for (String bad :
          List.of(
              at(open),
              at(general, elsewhere),
              at(general, reply),
              at(general, 0),
              "{}",
              "[1]",
              "x",
              "{\"conversationId\":\"a\"}")) {
        // 3秒に1回までなので、送るたびにつなぎ直す
        try (StompTestClient sender = connect(member, servers.second())) {
          type(sender, bad);
          // 同じ接続の、あとの SUBSCRIBE が処理されるのを待つ（切られていない）
          sender.subscribe("/user/queue/events");
          await()
              .until(() -> sender.messages().stream().filter(m -> m.contains("ready")).count() > 1);
        }
      }
      try (StompTestClient sender = connect(stranger, servers.second())) {
        type(sender, at(general));
      }
      try (StompTestClient sender = connect(member, servers.second())) {
        type(sender, at(general));
        watcher.awaitMessage("\"type\":\"typing\"");
      }
      probe(List.of(owner), watcher);

      assertThat(events(watcher, "typing"))
          .singleElement()
          .satisfies(e -> assertThat(e.get("userId").asLong()).isEqualTo(id(member)));
    }
  }
}
