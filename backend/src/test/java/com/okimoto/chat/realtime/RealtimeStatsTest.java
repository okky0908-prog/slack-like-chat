package com.okimoto.chat.realtime;

import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;

import com.okimoto.chat.realtime.redis.EventPublisher;
import com.okimoto.chat.realtime.websocket.RealtimeStats;
import com.okimoto.chat.support.StompTestClient;
import com.okimoto.chat.support.TwoServers;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;

/** 接続の数と、知らせを出してから WebSocket に書くまでの時間を、サーバーごとに記録する（docs/infrastructure.md 5章、N-52） */
@ExtendWith(OutputCaptureExtension.class)
class RealtimeStatsTest {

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
  void つながっているサーバーだけが_接続の数と配信の時間を記録する(CapturedOutput output) throws Exception {
    long user = TwoServers.newUserId();
    var first = servers.first().bean(RealtimeStats.class);
    var second = servers.second().bean(RealtimeStats.class);
    first.report();
    second.report();
    try (StompTestClient client = servers.second().connectAs(user)) {
      servers
          .first()
          .bean(EventPublisher.class)
          .publish(List.of(user), "test.measured", Map.of("n", 1));
      client.awaitMessage("test.measured");

      // 書き終えたことの記録は、届くより少しあとになることがある
      await()
          .atMost(Duration.ofSeconds(5))
          .untilAsserted(() -> {
            second.report();
            assertThat(output)
                .containsPattern(
                    "realtime_stats connections=1 deliveries=1 p50=\\d{1,4}ms p95=\\d{1,4}ms max=\\d{1,4}ms");
          });
      first.report();
      assertThat(output).contains("realtime_stats connections=0 deliveries=0 p50=0ms");
    }

    await()
        .atMost(Duration.ofSeconds(5))
        .untilAsserted(
            () -> assertThat(servers.second().bean(RealtimeStats.class).connections()).isZero());
  }
}
