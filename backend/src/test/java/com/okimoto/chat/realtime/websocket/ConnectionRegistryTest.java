package com.okimoto.chat.realtime.websocket;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.okimoto.chat.support.TestClock;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.data.redis.RedisConnectionFailureException;
import org.springframework.web.socket.CloseStatus;
import org.springframework.web.socket.WebSocketSession;
import org.springframework.web.socket.server.support.HttpSessionHandshakeInterceptor;

/** 接続の一覧の、ログインの確かめ直し（docs/api.md 4.1、N-41） */
class ConnectionRegistryTest {

  private final ConnectionRegistry registry =
      new ConnectionRegistry(Duration.ofSeconds(25), Clock.systemUTC());

  private WebSocketSession connected(String id, String loginId) {
    WebSocketSession session = mock(WebSocketSession.class);
    Map<String, Object> attributes = new HashMap<>();
    if (loginId != null) {
      attributes.put(HttpSessionHandshakeInterceptor.HTTP_SESSION_ID_ATTR_NAME, loginId);
    }
    when(session.getId()).thenReturn(id);
    when(session.getAttributes()).thenReturn(attributes);
    registry.register(session);
    return session;
  }

  @Test
  void N_41_ログインが消えていた接続だけを_4401で閉じる() throws Exception {
    WebSocketSession gone = connected("ws1", "login-gone");
    WebSocketSession alive = connected("ws2", "login-alive");

    registry.closeLoggedOut(loginId -> loginId.equals("login-alive"));

    verify(gone).close(ConnectionRegistry.LOGGED_OUT);
    verify(alive, never()).close(any(CloseStatus.class));
  }

  @Test
  void N_41_ログインを確かめられなければ_その回はどれも閉じない() throws Exception {
    WebSocketSession first = connected("ws1", "login-1");
    WebSocketSession second = connected("ws2", "login-2");

    registry.closeLoggedOut(loginId -> {
      if (loginId.equals("login-2")) {
        throw new RedisConnectionFailureException("Redis が止まっている");
      }
      return false;
    });

    verify(first, never()).close(any(CloseStatus.class));
    verify(second, never()).close(any(CloseStatus.class));
  }

  @Test
  void AC_F60_3_15秒のうちに何か届いた接続の人だけを_つながっているとみなす() {
    var clock = new TestClock(Instant.parse("2026-12-27T00:00:00Z"));
    var tracked = new ConnectionRegistry(Duration.ofSeconds(25), clock);
    for (String id : List.of("1", "2", "3")) {
      WebSocketSession session = mock(WebSocketSession.class);
      when(session.getId()).thenReturn("ws" + id);
      when(session.getPrincipal()).thenReturn(id.equals("3") ? null : () -> id);
      tracked.register(session);
    }
    clock.advance(Duration.ofSeconds(10));
    tracked.touch("ws1");
    clock.advance(Duration.ofSeconds(5));
    assertThat(tracked.activeUserIds(Duration.ofSeconds(15))).containsExactlyInAnyOrder(1L, 2L);

    clock.advance(Duration.ofMillis(1));
    assertThat(tracked.activeUserIds(Duration.ofSeconds(15))).containsExactly(1L);
  }
}
