package com.okimoto.chat.realtime.websocket;

import com.okimoto.chat.realtime.redis.Envelope;
import java.util.function.Consumer;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.messaging.simp.SimpMessagingTemplate;

/**
 * Redis から受け取った知らせを、このサーバーにつながっている宛先の人の受け口（{@code /user/queue/events}）へ送る（docs/api.md 4.3）。
 *
 * <p>本人宛てに送るので、同じ人が複数のタブを開いていれば、すべてに届く。このサーバーにつながっていない人の分は、簡易ブローカーが捨てる（ほかのサーバーが配る）
 */
public class EventDelivery implements Consumer<Envelope> {

  private final ObjectProvider<SimpMessagingTemplate> messaging;

  /** 送る部品は、最初に配るときに受け取る。STOMP の部品を、STOMP の設定とは別の順番で作らせないため（{@link ReadyNotifier} と同じ） */
  public EventDelivery(ObjectProvider<SimpMessagingTemplate> messaging) {
    this.messaging = messaging;
  }

  @Override
  public void accept(Envelope envelope) {
    var event = new Event(envelope.type(), envelope.data());
    var messaging = this.messaging.getObject();
    for (long userId : envelope.userIds()) {
      messaging.convertAndSendToUser(String.valueOf(userId), "/queue/events", event);
    }
  }
}
