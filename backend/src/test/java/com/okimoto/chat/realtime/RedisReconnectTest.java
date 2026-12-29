package com.okimoto.chat.realtime;

import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;

import com.github.dockerjava.api.model.ExposedPort;
import com.github.dockerjava.api.model.PortBinding;
import com.github.dockerjava.api.model.Ports;
import com.okimoto.chat.ChatApplication;
import com.okimoto.chat.realtime.service.ChannelWatchdog;
import com.okimoto.chat.support.StompTestClient;
import com.okimoto.chat.support.TestLogins;
import com.okimoto.chat.support.TestcontainersConfiguration;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.net.ServerSocket;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.boot.web.server.context.WebServerApplicationContext;
import org.springframework.context.ConfigurableApplicationContext;
import org.testcontainers.DockerClientFactory;
import org.testcontainers.containers.GenericContainer;

/**
 * Redis の購読をつなぎ直したら、このサーバーにつながっている接続へ {@code resync} を送る（docs/redis.md 7章・9章、docs/api.md
 * 4.3）。画面は、届いたら取りこぼしを確かめる。
 *
 * <p>ほかのテストと共有の Valkey は止められないので、このテスト専用の Valkey とアプリを起動する。Valkey
 * は、止めて戻してもポートが変わらないように、空いているポートに固定する。 自分あての確認の間隔と、戻ってこないとみなす時間は、テストでは縮める（本番は10秒・30秒）
 */
@ExtendWith(OutputCaptureExtension.class)
class RedisReconnectTest {

  private static final int VALKEY_HOST_PORT = freePort();

  private static final GenericContainer<?> VALKEY =
      TestcontainersConfiguration.newValkey()
          .withCreateContainerCmdModifier(cmd ->
              cmd.getHostConfig()
                  .withPortBindings(
                      new PortBinding(
                          Ports.Binding.bindPort(VALKEY_HOST_PORT),
                          new ExposedPort(TestcontainersConfiguration.VALKEY_PORT))));

  private static ConfigurableApplicationContext app;
  private static int port;

  @BeforeAll
  static void start() {
    VALKEY.start();
    // 起動の引数で渡す（application-test.yml の「つながらない宛先」より優先される）
    app =
        new SpringApplicationBuilder(
                ChatApplication.class, TestcontainersConfiguration.Postgres.class, TestLogins.class)
            .profiles("test")
            .run(
                "--server.port=0",
                "--spring.data.redis.host=" + VALKEY.getHost(),
                "--spring.data.redis.port=" + VALKEY_HOST_PORT,
                "--app.realtime.ping-interval=200ms",
                "--app.realtime.ping-timeout=1s");
    port = ((WebServerApplicationContext) app).getWebServer().getPort();
  }

  @AfterAll
  static void stop() {
    app.close();
    VALKEY.stop();
  }

  @Test
  void Redisを止めて戻すと_つながっている接続にresyncが届く() throws Exception {
    try (StompTestClient client = connect()) {
      var docker = DockerClientFactory.instance().client();

      docker.stopContainerCmd(VALKEY.getContainerId()).exec();
      docker.startContainerCmd(VALKEY.getContainerId()).exec();

      client.awaitMessage("\"type\":\"resync\"", Duration.ofSeconds(20));
    }
  }

  @Test
  void Redisが応えなくなってから戻ると_購読をつなぎ直してresyncが届く(CapturedOutput output) throws Exception {
    try (StompTestClient client = connect()) {
      var docker = DockerClientFactory.instance().client();

      // 一時停止すると、つながりは切れずに応えなくなる（待機系への切替で、古い主系への接続が残ったときと同じ）。
      // 見張りが Redis に書けないことに気づくまで待ってから、戻す
      docker.pauseContainerCmd(VALKEY.getContainerId()).exec();
      try {
        await()
            .atMost(Duration.ofSeconds(20))
            .until(() -> output.getAll().contains(ChannelWatchdog.PING_FAILED));
      } finally {
        docker.unpauseContainerCmd(VALKEY.getContainerId()).exec();
      }

      client.awaitMessage("\"type\":\"resync\"", Duration.ofSeconds(20));
    }
  }

  @Test
  void Redisが応えないと_ログインが要るAPIは503のUNAVAILABLEを返し_ログインの切れた401にはしない() throws Exception {
    var login = app.getBean(TestLogins.class).login(1L);
    var docker = DockerClientFactory.instance().client();

    docker.pauseContainerCmd(VALKEY.getContainerId()).exec();
    HttpResponse<String> response;
    try {
      response =
          HttpClient.newHttpClient()
              .send(
                  HttpRequest.newBuilder(URI.create("http://localhost:" + port + "/api/me"))
                      .header("Cookie", "SESSION=" + login.cookie())
                      .timeout(Duration.ofSeconds(10))
                      .build(),
                  HttpResponse.BodyHandlers.ofString());
    } finally {
      docker.unpauseContainerCmd(VALKEY.getContainerId()).exec();
    }

    assertThat(response.statusCode()).isEqualTo(503);
    assertThat(response.headers().firstValue("Content-Type")).hasValue("application/problem+json");
    assertThat(response.body()).contains("\"code\":\"UNAVAILABLE\"");
  }

  private static StompTestClient connect() throws Exception {
    var login = app.getBean(TestLogins.class).login(1L);
    var client = StompTestClient.connect(StompTestClient.Connect.loggedIn(port, login.cookie()));
    client.subscribeEvents().awaitMessage("\"type\":\"ready\"");
    return client;
  }

  private static int freePort() {
    try (var socket = new ServerSocket(0)) {
      return socket.getLocalPort();
    } catch (IOException e) {
      throw new UncheckedIOException(e);
    }
  }
}
