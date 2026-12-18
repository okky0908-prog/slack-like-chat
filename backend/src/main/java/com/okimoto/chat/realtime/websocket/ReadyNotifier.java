package com.okimoto.chat.realtime.websocket;

import java.util.Map;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.messaging.Message;
import org.springframework.messaging.MessageChannel;
import org.springframework.messaging.MessageHandler;
import org.springframework.messaging.simp.SimpMessageHeaderAccessor;
import org.springframework.messaging.simp.SimpMessageType;
import org.springframework.messaging.simp.SimpMessagingTemplate;
import org.springframework.messaging.simp.user.UserDestinationMessageHandler;
import org.springframework.messaging.support.ExecutorChannelInterceptor;

/**
 * 本人宛ての受け口の購読を受け付けたら、その接続だけに {@code ready} を送る（docs/api.md 4.3。F-40）。画面は、届いてから取りこぼしを確かめる。
 *
 * <p>購読を受け取った時点で送ると、購読の登録より先に届いて捨てられることがある。本人宛ての宛先を処理する部品（{@link
 * UserDestinationMessageHandler}）が、購読を簡易ブローカーに登録し終えたあとに送る
 */
public class ReadyNotifier implements ExecutorChannelInterceptor {

  /** 画面が購読してよい、ただ1つの受け口 */
  public static final String EVENTS = "/user/queue/events";

  /** 知らせの形（docs/api.md 4.1） */
  public record Event(String type, Map<String, Object> data) {}

  private final ObjectProvider<SimpMessagingTemplate> messaging;

  public ReadyNotifier(ObjectProvider<SimpMessagingTemplate> messaging) {
    this.messaging = messaging;
  }

  @Override
  public void afterMessageHandled(
      Message<?> message, MessageChannel channel, MessageHandler handler, Exception ex) {
    var headers = SimpMessageHeaderAccessor.wrap(message);
    if (ex != null
        || !(handler instanceof UserDestinationMessageHandler)
        || headers.getMessageType() != SimpMessageType.SUBSCRIBE
        || !EVENTS.equals(headers.getDestination())
        || headers.getUser() == null) {
      return;
    }
    var target = SimpMessageHeaderAccessor.create(SimpMessageType.MESSAGE);
    target.setSessionId(headers.getSessionId());
    target.setLeaveMutable(true);
    messaging
        .getObject()
        .convertAndSendToUser(
            headers.getUser().getName(),
            "/queue/events",
            new Event("ready", Map.of()),
            target.getMessageHeaders());
  }
}
