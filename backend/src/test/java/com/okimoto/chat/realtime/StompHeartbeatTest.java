package com.okimoto.chat.realtime;

import static org.assertj.core.api.Assertions.assertThat;

import com.okimoto.chat.realtime.websocket.ConnectionRegistry;
import com.okimoto.chat.support.StompTestClient;
import com.okimoto.chat.support.StompTestClient.Connect;
import com.okimoto.chat.support.TestLogins;
import com.okimoto.chat.support.TestcontainersConfiguration;
import java.time.Duration;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.SpringBootTest.WebEnvironment;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.context.annotation.Import;
import org.springframework.test.context.ActiveProfiles;

/**
 * 心拍（docs/api.md 4.1）。サーバーは接続ごとに最後に何かが届いた時刻を覚え、決まった時間届かなければ切る。
 *
 * <p>本番は10秒ごとの心拍・25秒で切る・5秒ごとに確かめる。テストでは時間を縮めて、同じ動きを確かめる
 */
@Import({TestcontainersConfiguration.class, TestLogins.class})
@SpringBootTest(
    webEnvironment = WebEnvironment.RANDOM_PORT,
    properties = {
      "app.websocket.heartbeat=200ms",
      "app.websocket.idle-timeout=1s",
      "app.websocket.idle-check-interval=200ms"
    })
@ActiveProfiles("test")
class StompHeartbeatTest {

  @LocalServerPort private int port;
  @Autowired private TestLogins logins;

  @Test
  void 何も届かなくなった接続は切り_心拍だけを送り続けている接続は切らない() throws Exception {
    // 心拍は改行だけのフレームなので、ほかに何も送らなくても、届いた時刻が取れていれば切られない
    var login = logins.login(1L);
    try (var beating =
            StompTestClient.connect(
                Connect.loggedIn(port, login.cookie()).withHeartbeat(200, 200));
        var silent = StompTestClient.connect(Connect.loggedIn(port, login.cookie()))) {

      // 先につないだ beating も、silent が切られるまでの時間（1秒以上）、心拍だけでつながっている
      assertThat(silent.awaitClose(Duration.ofSeconds(3)).getCode())
          .isEqualTo(ConnectionRegistry.IDLE.getCode());

      assertThat(beating.isOpen()).isTrue();
    }
  }
}
