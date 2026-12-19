package com.okimoto.chat.support;

import com.okimoto.chat.ChatApplication;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.boot.web.server.context.WebServerApplicationContext;
import org.springframework.context.ConfigurableApplicationContext;

/**
 * 2台の結合テスト（docs/test-plan.md 3.1）で使う、サーバー2つ。同じ DB・Valkey（{@link TestcontainersConfiguration}
 * の共有のコンテナ）に、別のポートでつなぐ。
 *
 * <p>{@code @SpringBootTest} を使わず、テストの中で Spring のアプリを2つ起動する。テストの文脈のキャッシュに入らないので、ほかの {@code
 * SpringBootTest} のテストの文脈と混ざらない。テストの組（クラス）の終わりに {@link #close()} で止める。
 *
 * <p>Valkey は共有なので、ここで出した知らせは、キャッシュに残っているほかのテストのアプリにも届く。宛先の人の ID は、ほかのテストと重ならない値にする（{@link
 * #newUserId()}）
 */
public final class TwoServers implements AutoCloseable {

  private static long nextUserId = 1_000_000;

  private final Server first;
  private final Server second;

  private TwoServers(Server first, Server second) {
    this.first = first;
    this.second = second;
  }

  /** サーバーを2つ起動する */
  public static TwoServers start() {
    Server first = Server.start();
    try {
      return new TwoServers(first, Server.start());
    } catch (RuntimeException e) {
      first.close();
      throw e;
    }
  }

  public Server first() {
    return first;
  }

  public Server second() {
    return second;
  }

  /** ほかのテスト（人の ID に 1 などを使う）と重ならない、人の ID */
  public static synchronized long newUserId() {
    return nextUserId++;
  }

  @Override
  public void close() {
    try {
      first.close();
    } finally {
      second.close();
    }
  }

  /** 起動したサーバー1つ */
  public record Server(ConfigurableApplicationContext app, int port) implements AutoCloseable {

    static Server start() {
      ConfigurableApplicationContext app =
          new SpringApplicationBuilder(
                  ChatApplication.class, TestcontainersConfiguration.class, TestLogins.class)
              .profiles("test")
              .properties("server.port=0")
              .run();
      return new Server(app, ((WebServerApplicationContext) app).getWebServer().getPort());
    }

    public <T> T bean(Class<T> type) {
      return app.getBean(type);
    }

    public TestLogins logins() {
      return bean(TestLogins.class);
    }

    /** この人としてログインし、このサーバーにつないで、本人宛ての受け口を購読する（ready まで待つ） */
    public StompTestClient connectAs(long userId) throws Exception {
      var login = logins().login(userId);
      var client = StompTestClient.connect(StompTestClient.Connect.loggedIn(port, login.cookie()));
      client.subscribeEvents().awaitMessage("\"type\":\"ready\"");
      return client;
    }

    @Override
    public void close() {
      app.close();
    }
  }
}
