package com.okimoto.chat.read;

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

/** 相手の既読の知らせ（docs/api.md 4.3 の post.readCounts、docs/features.md F-62） */
class ReadCountDeliveryTest {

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
            people.stream().map(ReadCountDeliveryTest::id).toList(),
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

  private static long seq(TestBrowser browser, long post) {
    return browser.get("/api/posts/" + post).json().get("post").get("seq").asLong();
  }

  /** 届いた知らせの、投稿ごとの一番大きい数 */
  private static Map<String, Integer> counts(StompTestClient client) {
    var counts = new HashMap<String, Integer>();
    for (JsonNode data : events(client, "post.readCounts")) {
      data.get("readCounts")
          .properties()
          .forEach(e -> counts.merge(e.getKey(), e.getValue().asInt(), Math::max));
    }
    return counts;
  }

  @Test
  void AC_F62_1_AC_F62_3_AC_F62_6_相手が読むと_書いた人だけに_投稿ごとの数が届く() throws Exception {
    TestBrowser owner = signedUp();
    TestBrowser member = signedUp();
    TestBrowser other = signedUp();
    JsonNode workspace = owner.post("/api/workspaces", Map.of("name", "開発")).json();
    long general = workspace.get("generalChannelId").asLong();
    TestWorkspaces.join(owner, workspace.get("id").asLong(), member);
    TestWorkspaces.join(owner, workspace.get("id").asLong(), other);
    long old = post(owner, general);
    member.put("/api/conversations/" + general + "/read", Map.of("seq", seq(owner, old)));
    long root = post(owner, general);
    long mine = post(member, general);
    long reply = reply(owner, general, root);
    long seq = seq(owner, reply);
    try (StompTestClient author = connect(owner, servers.first());
        StompTestClient reader = connect(member, servers.second());
        StompTestClient third = connect(other, servers.second())) {
      member.put("/api/conversations/" + general + "/read", Map.of("seq", seq));
      other.put("/api/conversations/" + general + "/read", Map.of("seq", seq));
      await().until(() -> counts(author).getOrDefault("" + root, 0) == 2);
      await().until(() -> counts(reader).containsKey("" + mine));
      assertThat(counts(author)).doesNotContainKey("" + reply);

      member.put("/api/posts/" + root + "/thread-read", Map.of("seq", seq));
      await().until(() -> counts(author).containsKey("" + reply));

      assertThat(counts(author)).containsEntry("" + reply, 1).doesNotContainKey("" + mine);
      assertThat(counts(reader)).containsOnlyKeys("" + mine);
      assertThat(events(third, "post.readCounts")).isEmpty();
      assertThat(events(author, "post.readCounts"))
          .allMatch(e -> e.get("conversationId").asLong() == general);

      // 書いた人がいなくなった会話の数は、もう送らない
      long last = post(other, general);
      other.delete("/api/workspaces/" + workspace.get("id").asLong() + "/members/me");
      owner.put("/api/conversations/" + general + "/read", Map.of("seq", seq(owner, last)));
      long probe = post(owner, general);
      member.put("/api/conversations/" + general + "/read", Map.of("seq", seq(owner, probe)));
      await().until(() -> counts(author).containsKey("" + probe));
      probe(List.of(other), third);
      assertThat(events(third, "post.readCounts")).isEmpty();
    }
  }
}
