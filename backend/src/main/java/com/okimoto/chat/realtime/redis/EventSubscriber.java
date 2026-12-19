package com.okimoto.chat.realtime.redis;

import java.util.function.Consumer;
import org.springframework.data.redis.connection.Message;
import org.springframework.data.redis.connection.MessageListener;
import org.springframework.data.redis.connection.SubscriptionListener;
import tools.jackson.databind.json.JsonMapper;

/**
 * {@code chat:events} から知らせを受け取り、配る部品に渡す（docs/redis.md 7章）。
 *
 * <ul>
 *   <li>読めない知らせは、例外のまま返す。購読の部品（{@code RedisMessageListenerContainer}）が警告を記録して捨て、そのあとの知らせも受け取り続ける
 *   <li>購読が済むたびに（起動のときと、つなぎ直したとき）、{@code onSubscribed} を呼ぶ
 * </ul>
 */
public class EventSubscriber implements MessageListener, SubscriptionListener {

  private final JsonMapper json;
  private final Consumer<Envelope> deliver;
  private final Runnable onSubscribed;

  public EventSubscriber(JsonMapper json, Consumer<Envelope> deliver, Runnable onSubscribed) {
    this.json = json;
    this.deliver = deliver;
    this.onSubscribed = onSubscribed;
  }

  @Override
  public void onMessage(Message message, byte[] pattern) {
    deliver.accept(json.readValue(message.getBody(), Envelope.class));
  }

  @Override
  public void onChannelSubscribed(byte[] channel, long count) {
    onSubscribed.run();
  }
}
