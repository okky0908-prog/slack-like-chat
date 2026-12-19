package com.okimoto.chat.realtime.websocket;

import org.springframework.web.socket.CloseStatus;
import org.springframework.web.socket.WebSocketHandler;
import org.springframework.web.socket.WebSocketMessage;
import org.springframework.web.socket.WebSocketSession;
import org.springframework.web.socket.handler.WebSocketHandlerDecorator;

/**
 * STOMP の処理の手前で、つながった・届いた・閉じたを {@link ConnectionRegistry} に伝える。
 *
 * <p>STOMP の心拍（改行だけのフレーム）も、ここでは1つの届いたものとして数えられる（docs/api.md 4.5）
 */
public class ConnectionTrackingHandler extends WebSocketHandlerDecorator {

  private final ConnectionRegistry registry;

  public ConnectionTrackingHandler(WebSocketHandler delegate, ConnectionRegistry registry) {
    super(delegate);
    this.registry = registry;
  }

  @Override
  public void afterConnectionEstablished(WebSocketSession session) throws Exception {
    registry.register(session);
    super.afterConnectionEstablished(session);
  }

  @Override
  public void handleMessage(WebSocketSession session, WebSocketMessage<?> message)
      throws Exception {
    registry.touch(session.getId());
    super.handleMessage(session, message);
  }

  @Override
  public void afterConnectionClosed(WebSocketSession session, CloseStatus closeStatus)
      throws Exception {
    registry.unregister(session.getId());
    super.afterConnectionClosed(session, closeStatus);
  }
}
