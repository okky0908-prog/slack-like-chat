package com.okimoto.chat.realtime.websocket;

import java.util.Map;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.messaging.simp.SimpMessagingTemplate;
import org.springframework.messaging.simp.user.SimpUserRegistry;

/**
 * このサーバーにつながっている接続すべてに {@code resync} を送る（docs/api.md 4.3。F-40）。Redis の購読をつなぎ直したときに使う。
 * つなぎ直すまでの知らせは届いていないかもしれないので、画面は、届いたら取りこぼしを確かめる
 */
public class ResyncNotifier implements Runnable {

  private final ObjectProvider<SimpMessagingTemplate> messaging;
  private final ObjectProvider<SimpUserRegistry> users;

  /** 送る部品は、送るときに受け取る（{@link EventDelivery} と同じ理由） */
  public ResyncNotifier(
      ObjectProvider<SimpMessagingTemplate> messaging, ObjectProvider<SimpUserRegistry> users) {
    this.messaging = messaging;
    this.users = users;
  }

  @Override
  public void run() {
    var event = new Event("resync", Map.of());
    var template = messaging.getObject();
    // 本人宛てに送ると、このサーバーにあるその人の接続すべてに届く
    for (var user : users.getObject().getUsers()) {
      template.convertAndSendToUser(user.getName(), "/queue/events", event);
    }
  }
}
