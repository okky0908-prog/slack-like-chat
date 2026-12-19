package com.okimoto.chat.support;

import static org.awaitility.Awaitility.await;

import java.lang.reflect.Type;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.List;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import org.jspecify.annotations.Nullable;
import org.springframework.messaging.converter.SimpleMessageConverter;
import org.springframework.messaging.simp.stomp.StompFrameHandler;
import org.springframework.messaging.simp.stomp.StompHeaders;
import org.springframework.messaging.simp.stomp.StompSession;
import org.springframework.messaging.simp.stomp.StompSessionHandlerAdapter;
import org.springframework.scheduling.concurrent.ThreadPoolTaskScheduler;
import org.springframework.util.MimeTypeUtils;
import org.springframework.web.socket.CloseStatus;
import org.springframework.web.socket.WebSocketHandler;
import org.springframework.web.socket.WebSocketHttpHeaders;
import org.springframework.web.socket.WebSocketSession;
import org.springframework.web.socket.client.WebSocketClient;
import org.springframework.web.socket.client.standard.StandardWebSocketClient;
import org.springframework.web.socket.handler.WebSocketHandlerDecorator;
import org.springframework.web.socket.messaging.WebSocketStompClient;

/**
 * テスト用の STOMP の画面（docs/test-plan.md 8章）。届いた知らせを順にためて、条件に合うものを Awaitility で待つ。
 *
 * <p>閉じられたときの終了コードと、STOMP の ERROR も記録する。「届かないこと」は、届くべき別の知らせを待ってから、ためたものに対象がないことで確かめる
 */
public final class StompTestClient implements AutoCloseable {

  /** テストで使う接続元（application-test.yml の app.websocket.allowed-origins と同じ） */
  public static final String ORIGIN = "http://localhost:5173";

  private static final Duration WAIT = Duration.ofSeconds(5);

  private final List<String> messages = new CopyOnWriteArrayList<>();
  private final List<String> errors = new CopyOnWriteArrayList<>();
  private final AtomicReference<CloseStatus> closeStatus = new AtomicReference<>();
  private final ThreadPoolTaskScheduler scheduler = new ThreadPoolTaskScheduler();
  private final WebSocketStompClient client;
  private @Nullable StompSession session;

  private StompTestClient(long[] heartbeat) {
    scheduler.setPoolSize(1);
    scheduler.initialize();
    client = new WebSocketStompClient(new RecordingClient(new StandardWebSocketClient()));
    // 本文は、種類（JSON・文字）を問わずバイト列で受け取り、ここで文字にする
    client.setMessageConverter(new SimpleMessageConverter());
    client.setTaskScheduler(scheduler);
    client.setDefaultHeartbeat(heartbeat);
  }

  /** つなぐときの条件。値を省いたものは送らない */
  public record Connect(
      int port,
      @Nullable String sessionCookie,
      @Nullable String origin,
      @Nullable String xsrfCookie,
      @Nullable String xsrfHeader,
      long[] heartbeat) {

    /** ログインの Cookie と、正しい接続元・CSRF の値でつなぐ（心拍は送らない） */
    public static Connect loggedIn(int port, String sessionCookie) {
      return new Connect(port, sessionCookie, ORIGIN, "xsrf-test", "xsrf-test", new long[] {0, 0});
    }

    public Connect withOrigin(@Nullable String value) {
      return new Connect(port, sessionCookie, value, xsrfCookie, xsrfHeader, heartbeat);
    }

    public Connect withXsrfHeader(@Nullable String value) {
      return new Connect(port, sessionCookie, origin, xsrfCookie, value, heartbeat);
    }

    public Connect withHeartbeat(long send, long receive) {
      return new Connect(
          port, sessionCookie, origin, xsrfCookie, xsrfHeader, new long[] {send, receive});
    }
  }

  /** つなぐ。CONNECTED まで待ち、失敗したら、HTTP で断られた・ERROR が届いた、などの理由の例外を投げる */
  public static StompTestClient connect(Connect connect) throws Exception {
    var stomp = new StompTestClient(connect.heartbeat());
    try {
      stomp.session = stomp.start(connect).get(WAIT.toSeconds(), TimeUnit.SECONDS);
      return stomp;
    } catch (Exception e) {
      stomp.close();
      throw e;
    }
  }

  /** つなぐだけ試す（CONNECTED を待たない）。ERROR や、閉じられたことを確かめるときに使う */
  public static StompTestClient attempt(Connect connect) {
    var stomp = new StompTestClient(connect.heartbeat());
    stomp.start(connect);
    return stomp;
  }

  private CompletableFuture<StompSession> start(Connect connect) {
    var handshake = new WebSocketHttpHeaders();
    StringBuilder cookies = new StringBuilder();
    if (connect.sessionCookie() != null) {
      cookies.append("SESSION=").append(connect.sessionCookie());
    }
    if (connect.xsrfCookie() != null) {
      cookies
          .append(cookies.isEmpty() ? "" : "; ")
          .append("XSRF-TOKEN=")
          .append(connect.xsrfCookie());
    }
    if (!cookies.isEmpty()) {
      handshake.add("Cookie", cookies.toString());
    }
    if (connect.origin() != null) {
      handshake.setOrigin(connect.origin());
    }
    var stompHeaders = new StompHeaders();
    if (connect.xsrfHeader() != null) {
      stompHeaders.add("X-XSRF-TOKEN", connect.xsrfHeader());
    }
    return client.connectAsync(
        URI.create("ws://localhost:" + connect.port() + "/ws"),
        handshake,
        stompHeaders,
        new StompSessionHandlerAdapter() {
          @Override
          public void handleFrame(StompHeaders headers, @Nullable Object payload) {
            // セッションの宛先のない知らせは ERROR だけ
            errors.add(String.valueOf(headers.getFirst("message")));
          }

          @Override
          public Type getPayloadType(StompHeaders headers) {
            return byte[].class;
          }
        });
  }

  /** 本人宛ての受け口を購読する */
  public StompTestClient subscribeEvents() {
    subscribe("/user/queue/events");
    return this;
  }

  /** 購読する（許していない購読先を試すときにも使う） */
  public void subscribe(String destination) {
    session()
        .subscribe(
            destination,
            new StompFrameHandler() {
              @Override
              public Type getPayloadType(StompHeaders headers) {
                return byte[].class;
              }

              @Override
              public void handleFrame(StompHeaders headers, @Nullable Object payload) {
                messages.add(new String((byte[]) payload, StandardCharsets.UTF_8));
              }
            });
  }

  /** 画面からサーバーへ送る */
  public void send(String destination, String json) {
    var headers = new StompHeaders();
    headers.setDestination(destination);
    headers.setContentType(MimeTypeUtils.APPLICATION_JSON);
    session().send(headers, json.getBytes(StandardCharsets.UTF_8));
  }

  /** 届いた知らせ（本文の JSON）。届いた順 */
  public List<String> messages() {
    return List.copyOf(messages);
  }

  /** 本文にこの文字を含む知らせが届くまで待つ */
  public void awaitMessage(String containing) {
    awaitMessage(containing, WAIT);
  }

  /** 本文にこの文字を含む知らせが届くまで、決めた時間まで待つ */
  public void awaitMessage(String containing, Duration atMost) {
    await()
        .atMost(atMost)
        .until(() -> messages.stream().anyMatch(message -> message.contains(containing)));
  }

  /** STOMP の ERROR が届いて、閉じられるまで待つ */
  public void awaitErrorAndClose() {
    await().atMost(WAIT).until(() -> !errors.isEmpty() && closeStatus.get() != null);
  }

  /** 閉じられるまで待ち、終了コードを返す */
  public CloseStatus awaitClose(Duration atMost) {
    await().atMost(atMost).until(() -> closeStatus.get() != null);
    return closeStatus.get();
  }

  public boolean isOpen() {
    return closeStatus.get() == null;
  }

  public List<String> errors() {
    return List.copyOf(errors);
  }

  private StompSession session() {
    if (session == null) {
      throw new IllegalStateException("つながっていない");
    }
    return session;
  }

  @Override
  public void close() {
    if (session != null && session.isConnected()) {
      session.disconnect();
    }
    client.stop();
    scheduler.shutdown();
  }

  /** WebSocket が閉じられたときの終了コードを記録する（STOMP の部品からは見えないため） */
  private final class RecordingClient implements WebSocketClient {
    private final WebSocketClient delegate;

    RecordingClient(WebSocketClient delegate) {
      this.delegate = delegate;
    }

    @Override
    public CompletableFuture<WebSocketSession> execute(
        WebSocketHandler handler, String uriTemplate, @Nullable Object... uriVariables) {
      return delegate.execute(record(handler), uriTemplate, uriVariables);
    }

    @Override
    public CompletableFuture<WebSocketSession> execute(
        WebSocketHandler handler, @Nullable WebSocketHttpHeaders headers, URI uri) {
      return delegate.execute(record(handler), headers, uri);
    }

    private WebSocketHandler record(WebSocketHandler handler) {
      return new WebSocketHandlerDecorator(handler) {
        @Override
        public void afterConnectionClosed(WebSocketSession session, CloseStatus status)
            throws Exception {
          closeStatus.set(status);
          super.afterConnectionClosed(session, status);
        }
      };
    }
  }
}
