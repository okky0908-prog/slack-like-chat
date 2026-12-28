package com.okimoto.chat.realtime.websocket;

import java.io.IOException;
import java.time.Clock;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicLong;
import java.util.function.Predicate;
import java.util.stream.Collectors;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.event.ContextClosedEvent;
import org.springframework.context.event.EventListener;
import org.springframework.scheduling.concurrent.ThreadPoolTaskScheduler;
import org.springframework.session.events.SessionDestroyedEvent;
import org.springframework.web.socket.CloseStatus;
import org.springframework.web.socket.WebSocketSession;
import org.springframework.web.socket.server.support.HttpSessionHandshakeInterceptor;

/**
 * このサーバーにつながっている WebSocket の一覧（docs/api.md 4.1・4.4）。
 *
 * <ul>
 *   <li>接続ごとに、最後に何かが届いた時刻（心拍を含む）を覚え、決まった時間届かなければ {@link #IDLE} で切る
 *   <li>ログインの状態が消えたら（ログアウト・パスワードの変更・退会・期限切れ）、そのログインでつないだ接続を {@link #LOGGED_OUT}
 *       で閉じる。ほかのサーバーで消えたときも、Valkey の通知を受けて Spring Session が知らせる
 *   <li>消えたという通知が届かなかったときに備え、決まった間隔でログインの状態を確かめ直す（{@link #closeLoggedOut}）
 *   <li>サーバーが止まるとき、すべての接続を {@link CloseStatus#SERVICE_RESTARTED}（1012）で閉じる
 * </ul>
 *
 * <p>Spring Session の WebSocket の仕組み（WebSocketRegistryListener）は使わない。ログインが消えたときに 1008 で閉じ、4401
 * にできないため
 */
public class ConnectionRegistry {

  /** ログインが切れた。画面はログイン画面へ移る */
  public static final CloseStatus LOGGED_OUT = new CloseStatus(4401, "logged out");

  /** 決まった時間、心拍も含めて何も届かなかった。画面はつなぎ直す */
  public static final CloseStatus IDLE = new CloseStatus(4408, "idle");

  private static final Logger log = LoggerFactory.getLogger(ConnectionRegistry.class);

  private record Connection(WebSocketSession session, AtomicLong lastSeen) {}

  private final Map<String, Connection> connections = new ConcurrentHashMap<>();
  private final Duration idleTimeout;
  private final Clock clock;
  private final ThreadPoolTaskScheduler idleCheck = new ThreadPoolTaskScheduler();

  public ConnectionRegistry(Duration idleTimeout, Clock clock) {
    this.idleTimeout = idleTimeout;
    this.clock = clock;
  }

  /** 何も届かない接続を、決まった間隔で確かめて切り始める */
  public void startIdleCheck(Duration interval) {
    idleCheck.setPoolSize(1);
    idleCheck.setThreadNamePrefix("ws-idle-");
    idleCheck.initialize();
    idleCheck.scheduleWithFixedDelay(this::closeIdle, interval);
  }

  public void stopIdleCheck() {
    idleCheck.shutdown();
  }

  public void register(WebSocketSession session) {
    connections.put(session.getId(), new Connection(session, new AtomicLong(clock.millis())));
  }

  public void unregister(String sessionId) {
    connections.remove(sessionId);
  }

  /** 今つながっている数 */
  public int size() {
    return connections.size();
  }

  /** 何かが届いた（心拍の改行だけのフレームも含む） */
  public void touch(String sessionId) {
    Connection connection = connections.get(sessionId);
    if (connection != null) {
      connection.lastSeen().set(clock.millis());
    }
  }

  /** この時間のうちに、何かが届いた接続の人（docs/redis.md 5章）。突然切れた通信を、つながっているとみなし続けないため */
  public Set<Long> activeUserIds(Duration within) {
    long limit = clock.millis() - within.toMillis();
    return connections.values().stream()
        .filter(connection -> connection.lastSeen().get() >= limit)
        .map(connection -> connection.session().getPrincipal())
        .filter(Objects::nonNull)
        .map(principal -> Long.valueOf(principal.getName()))
        .collect(Collectors.toSet());
  }

  /** 決まった時間、何も届いていない接続を切る（決まった間隔で呼ぶ） */
  public void closeIdle() {
    long limit = clock.millis() - idleTimeout.toMillis();
    connections.values().stream()
        .filter(connection -> connection.lastSeen().get() < limit)
        .forEach(connection -> close(connection, IDLE));
  }

  /**
   * ログインの状態がもう無い接続を {@link #LOGGED_OUT} で閉じる（docs/api.md 4.1、N-41）。消えたという通知が届かなかったとき（Redis
   * の障害など）の備えで、決まった間隔で呼ぶ。確かめられない（Redis が使えない）ときは、その回はどれも閉じない
   */
  public void closeLoggedOut(Predicate<String> loginExists) {
    List<Connection> gone = new ArrayList<>();
    try {
      for (Connection connection : connections.values()) {
        Object loginId =
            connection
                .session()
                .getAttributes()
                .get(HttpSessionHandshakeInterceptor.HTTP_SESSION_ID_ATTR_NAME);
        if (!(loginId instanceof String id) || !loginExists.test(id)) {
          gone.add(connection);
        }
      }
    } catch (RuntimeException e) {
      log.warn("ログインの状態を確かめられなかったので、この回はどの接続も閉じない", e);
      return;
    }
    gone.forEach(connection -> close(connection, LOGGED_OUT));
  }

  /** ログインの状態が消えた（ログアウト・パスワードの変更・退会・期限切れ） */
  @EventListener
  public void onLoginDestroyed(SessionDestroyedEvent event) {
    connections.values().stream()
        .filter(connection ->
            event
                .getSessionId()
                .equals(
                    connection
                        .session()
                        .getAttributes()
                        .get(HttpSessionHandshakeInterceptor.HTTP_SESSION_ID_ATTR_NAME)))
        .forEach(connection -> close(connection, LOGGED_OUT));
  }

  /** サーバーが止まる。WebSocket の部品が止まる（1001 で閉じる）より前に届く知らせで、先に閉じる */
  @EventListener(ContextClosedEvent.class)
  public void onShutdown() {
    connections.values().forEach(connection -> close(connection, CloseStatus.SERVICE_RESTARTED));
  }

  private void close(Connection connection, CloseStatus status) {
    try {
      connection.session().close(status);
    } catch (IOException | IllegalStateException e) {
      log.debug("WebSocket を閉じられなかった（すでに閉じている）", e);
    } finally {
      connections.remove(connection.session().getId());
    }
  }
}
