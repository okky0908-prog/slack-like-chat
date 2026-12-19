package com.okimoto.chat.realtime;

import static org.assertj.core.api.Assertions.assertThat;

import com.okimoto.chat.realtime.redis.EventPublisher;
import com.okimoto.chat.support.StompTestClient;
import com.okimoto.chat.support.TwoServers;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.stream.IntStream;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.springframework.data.redis.core.StringRedisTemplate;

/**
 * 2台の結合テスト（docs/test-plan.md 3.1・4.3）。サーバー1で出した知らせが、Redis の {@code chat:events}
 * を通って、どちらのサーバーにつながった人にも届く（docs/redis.md 7章）。
 *
 * <p>段階0 では、宛先を人の ID で指定する最小の形だけを確かめる。会話の参加者を DB で確かめてから配る形は、段階2 の配信の PR で足す
 */
class CrossServerDeliveryTest {

  private static TwoServers servers;

  @BeforeAll
  static void startServers() {
    servers = TwoServers.start();
  }

  @AfterAll
  static void stopServers() {
    servers.close();
  }

  @Test
  void サーバー1で出した知らせが_サーバー2につながった人にも_出したサーバーにつながった人にも届く() throws Exception {
    long onFirst = TwoServers.newUserId();
    long onSecond = TwoServers.newUserId();
    try (StompTestClient first = servers.first().connectAs(onFirst);
        StompTestClient second = servers.second().connectAs(onSecond)) {

      publishFromFirst(List.of(onFirst, onSecond), "test.hello", Map.of("text", "こんにちは"));

      second.awaitMessage("\"type\":\"test.hello\"");
      first.awaitMessage("\"type\":\"test.hello\"");
      assertThat(second.messages())
          .filteredOn(m -> m.contains("test.hello"))
          .containsExactly("{\"type\":\"test.hello\",\"data\":{\"text\":\"こんにちは\"}}");
    }
  }

  @Test
  void 宛先でない人には_どちらのサーバーにつながっていても届かない() throws Exception {
    long addressee = TwoServers.newUserId();
    long other = TwoServers.newUserId();
    try (StompTestClient target = servers.second().connectAs(addressee);
        StompTestClient otherOnFirst = servers.first().connectAs(other);
        StompTestClient otherOnSecond = servers.second().connectAs(other)) {

      publishFromFirst(List.of(addressee), "test.secret", Map.of());
      target.awaitMessage("test.secret");
      // 知らせの通り道は1本なので、あとに出した知らせが届いた時点で、先の知らせは配り終えている
      publishFromFirst(List.of(other), "test.probe", Map.of());
      otherOnFirst.awaitMessage("test.probe");
      otherOnSecond.awaitMessage("test.probe");

      assertThat(otherOnFirst.messages()).noneMatch(m -> m.contains("test.secret"));
      assertThat(otherOnSecond.messages()).noneMatch(m -> m.contains("test.secret"));
    }
  }

  @Test
  void 同じ知らせは_1回だけ届く() throws Exception {
    long user = TwoServers.newUserId();
    try (StompTestClient client = servers.second().connectAs(user)) {

      publishFromFirst(List.of(user), "test.once", Map.of());
      publishFromFirst(List.of(user), "test.probe", Map.of());
      client.awaitMessage("test.probe");

      assertThat(client.messages()).filteredOn(m -> m.contains("test.once")).hasSize(1);
    }
  }

  @Test
  void 知らせは_出した順に届く() throws Exception {
    long user = TwoServers.newUserId();
    try (StompTestClient client = servers.second().connectAs(user)) {

      for (int i = 0; i < 100; i++) {
        publishFromFirst(List.of(user), "test.order", Map.of("n", i));
      }
      client.awaitMessage("\"n\":99}");

      assertThat(client.messages())
          .filteredOn(m -> m.contains("test.order"))
          .containsExactlyElementsOf(
              IntStream.range(0, 100)
                  .mapToObj(i -> "{\"type\":\"test.order\",\"data\":{\"n\":" + i + "}}")
                  .toList());
    }
  }

  @Test
  void 読めない知らせが届いても_捨てて_そのあとの知らせは届く() throws Exception {
    long user = TwoServers.newUserId();
    try (StompTestClient client = servers.second().connectAs(user)) {

      servers
          .first()
          .bean(StringRedisTemplate.class)
          .convertAndSend(EventPublisher.CHANNEL, "JSON ではない");
      publishFromFirst(List.of(user), "test.after", Map.of());

      client.awaitMessage("test.after");
    }
  }

  @Test
  void サーバー1でログインの状態を消すと_サーバー2の接続も4401で閉じる() throws Exception {
    long user = TwoServers.newUserId();
    var login = servers.first().logins().login(user);
    try (StompTestClient client =
        StompTestClient.connect(
            StompTestClient.Connect.loggedIn(servers.second().port(), login.cookie()))) {
      client.subscribeEvents().awaitMessage("ready");

      servers.first().logins().delete(login);

      assertThat(client.awaitClose(Duration.ofSeconds(1)).getCode()).isEqualTo(4401);
    }
  }

  private static void publishFromFirst(List<Long> userIds, String type, Map<String, ?> data) {
    servers.first().bean(EventPublisher.class).publish(userIds, type, data);
  }
}
