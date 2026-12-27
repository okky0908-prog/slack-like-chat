package com.okimoto.chat.presence.websocket;

import com.okimoto.chat.presence.config.PresenceProperties;
import com.okimoto.chat.presence.service.PresenceService;
import com.okimoto.chat.realtime.websocket.ConnectionRegistry;
import java.util.List;
import org.springframework.context.event.EventListener;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.web.socket.messaging.SessionConnectedEvent;

/** このサーバーの接続から、だれの画面が開いているかを伝える（docs/redis.md 5章）。閉じたときは何もせず、期限が切れるのを待つ */
@Component
public class PresenceTracker {

  private final ConnectionRegistry connections;
  private final PresenceService presence;
  private final PresenceProperties properties;

  public PresenceTracker(
      ConnectionRegistry connections, PresenceService presence, PresenceProperties properties) {
    this.connections = connections;
    this.presence = presence;
    this.properties = properties;
  }

  @EventListener
  public void onConnected(SessionConnectedEvent event) {
    if (event.getUser() != null) {
      presence.seen(List.of(Long.valueOf(event.getUser().getName())));
    }
  }

  /** 延ばしてから片づける（ちょうど期限の人を、つながっているのにオフラインにしないように） */
  @Scheduled(
      fixedDelayString = "${app.presence.interval}",
      initialDelayString = "${app.presence.interval}")
  public void refresh() {
    presence.seen(connections.activeUserIds(properties.activeWithin()));
    presence.sweep();
  }
}
