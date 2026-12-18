package com.okimoto.chat.realtime;

import static org.assertj.core.api.Assertions.assertThat;

import com.okimoto.chat.ChatApplication;
import com.okimoto.chat.support.StompTestClient;
import com.okimoto.chat.support.TestLogins;
import com.okimoto.chat.support.TestcontainersConfiguration;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.WebSocket;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionStage;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.Test;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.boot.web.server.context.WebServerApplicationContext;
import org.springframework.context.ConfigurableApplicationContext;

/**
 * サーバーの入れ替えで止まるとき、つながっている画面を 1012 で閉じる（docs/api.md 4.4。画面はつなぎ直す）。
 *
 * <p>止めるので、ほかのテストと共有しないアプリをこのテストの中で起動する。終了コードは JDK の WebSocket で受け取る。テスト用の STOMP の画面（Tomcat の
 * WebSocket）は、1012〜2999 を誤りとして 1002 に置き換えてしまうため（ブラウザは 1012 を受け付ける）
 */
class StompShutdownTest {

  @Test
  void サーバーが止まるとき_1012で閉じる() throws Exception {
    ConfigurableApplicationContext app =
        new SpringApplicationBuilder(
                ChatApplication.class, TestcontainersConfiguration.class, TestLogins.class)
            .profiles("test")
            .properties("server.port=0")
            .run();
    int port = ((WebServerApplicationContext) app).getWebServer().getPort();
    var login = app.getBean(TestLogins.class).login(1L);
    var closed = new CompletableFuture<Integer>();

    HttpClient.newHttpClient()
        .newWebSocketBuilder()
        .header("Cookie", "SESSION=" + login.cookie())
        .header("Origin", StompTestClient.ORIGIN)
        .buildAsync(
            URI.create("ws://localhost:" + port + "/ws"),
            new WebSocket.Listener() {
              @Override
              public CompletionStage<?> onClose(WebSocket socket, int statusCode, String reason) {
                closed.complete(statusCode);
                return null;
              }

              @Override
              public void onError(WebSocket socket, Throwable error) {
                closed.completeExceptionally(error);
              }
            })
        .get(5, TimeUnit.SECONDS);

    app.close();

    assertThat(closed.get(5, TimeUnit.SECONDS)).isEqualTo(1012);
  }
}
