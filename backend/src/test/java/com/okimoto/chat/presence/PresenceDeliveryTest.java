package com.okimoto.chat.presence;

import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;

import com.okimoto.chat.presence.websocket.PresenceTracker;
import com.okimoto.chat.realtime.redis.EventPublisher;
import com.okimoto.chat.support.StompTestClient;
import com.okimoto.chat.support.TestBrowser;
import com.okimoto.chat.support.TestWorkspaces;
import com.okimoto.chat.support.TwoServers;
import com.okimoto.chat.support.TwoServers.Server;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.concurrent.atomic.AtomicLong;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.springframework.data.redis.core.StringRedisTemplate;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * オンライン状態（docs/features.md F-60、docs/redis.md
 * 5章）。定期の処理は、テストの設定で止めてあり、テストから呼ぶ。30秒の期限は、記録の時刻を過去にして過ぎたことにする
 */
class PresenceDeliveryTest {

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
    String username = "o" + Long.toString(System.nanoTime(), 36) + NAMES.incrementAndGet();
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
            people.stream().map(PresenceDeliveryTest::id).toList(),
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

  private record Team(TestBrowser owner, TestBrowser member, long workspace) {}

  private static Team team() {
    TestBrowser owner = signedUp();
    TestBrowser member = signedUp();
    long workspace = owner.post("/api/workspaces", Map.of("name", "開発")).json().get("id").asLong();
    TestWorkspaces.join(owner, workspace, member);
    return new Team(owner, member, workspace);
  }

  private static List<Long> online(TestBrowser browser, long workspace) {
    return browser
        .get("/api/workspaces/" + workspace + "/presence")
        .json()
        .get("userIds")
        .valueStream()
        .map(JsonNode::asLong)
        .toList();
  }

  /** 期限を過ぎたことにする */
  private static void expire(TestBrowser browser) {
    servers
        .first()
        .bean(StringRedisTemplate.class)
        .opsForZSet()
        .add("chat:online", String.valueOf(id(browser)), 1);
  }

  /** 10秒ごとの処理を、2台で1回ずつ */
  private static void tick() {
    servers.second().bean(PresenceTracker.class).refresh();
    servers.first().bean(PresenceTracker.class).refresh();
  }

  @Test
  void AC_F60_1_AC_F60_4_開くと別のサーバーの人にも1回だけオンラインと知らせ_共通のワークスペースがない人には知らせない() throws Exception {
    Team team = team();
    TestBrowser stranger = signedUp();
    long memberId = id(team.member());
    try (StompTestClient owner = connect(team.owner(), servers.first());
        StompTestClient other = connect(stranger, servers.first())) {
      assertThat(online(team.owner(), team.workspace())).containsExactly(id(team.owner()));

      try (StompTestClient member = connect(team.member(), servers.second());
          StompTestClient secondTab = connect(team.member(), servers.first())) {
        owner.awaitMessage("\"userId\":" + memberId);
        tick();
        probe(List.of(team.owner(), stranger), owner, other);

        assertThat(events(owner, "presence.changed"))
            .filteredOn(e -> e.get("userId").asLong() == memberId)
            .singleElement()
            .satisfies(e -> assertThat(e.get("online").asBoolean()).isTrue());
        assertThat(events(other, "presence.changed"))
            .noneMatch(e -> e.get("userId").asLong() == memberId);
        assertThat(online(team.owner(), team.workspace()))
            .containsExactlyInAnyOrder(id(team.owner()), memberId);
      }
    }
    assertThat(stranger.get("/api/workspaces/" + team.workspace() + "/presence").status())
        .isEqualTo(404);
  }

  @Test
  void AC_F60_2_1つ閉じてもオンラインのままで_すべて閉じて期限が過ぎると_1回だけオフラインと知らせる() throws Exception {
    Team team = team();
    long memberId = id(team.member());
    try (StompTestClient owner = connect(team.owner(), servers.first())) {
      StompTestClient firstTab = connect(team.member(), servers.first());
      try (StompTestClient secondTab = connect(team.member(), servers.second())) {
        firstTab.close();
        firstTab.awaitClose(Duration.ofSeconds(5));
        expire(team.member());
        tick();
        probe(List.of(team.owner()), owner);
        assertThat(events(owner, "presence.changed")).allMatch(e -> e.get("online").asBoolean());
        assertThat(online(team.owner(), team.workspace())).contains(memberId);
        secondTab.close();
        secondTab.awaitClose(Duration.ofSeconds(5));
      }
      // 閉じただけでは変えない（再読み込みで、ちらつかないように）
      await()
          .untilAsserted(() -> {
            expire(team.member());
            tick();
            assertThat(online(team.owner(), team.workspace())).doesNotContain(memberId);
          });
      tick();
      probe(List.of(team.owner()), owner);

      assertThat(events(owner, "presence.changed"))
          .filteredOn(e -> e.get("userId").asLong() == memberId)
          .filteredOn(e -> !e.get("online").asBoolean())
          .hasSize(1);
    }
  }

  @Test
  void Redisの記録が消えても_次の処理で戻る() throws Exception {
    Team team = team();
    try (StompTestClient member = connect(team.member(), servers.second())) {
      servers
          .first()
          .bean(StringRedisTemplate.class)
          .opsForZSet()
          .remove("chat:online", String.valueOf(id(team.member())));
      assertThat(online(team.owner(), team.workspace())).isEmpty();

      tick();

      assertThat(online(team.owner(), team.workspace())).containsExactly(id(team.member()));
    }
  }
}
