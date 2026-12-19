package com.okimoto.chat.realtime.redis;

import java.util.function.Consumer;
import org.springframework.data.redis.connection.Message;
import org.springframework.data.redis.connection.MessageListener;
import tools.jackson.databind.json.JsonMapper;

/**
 * {@code chat:events} から知らせを受け取り、配る部品に渡す（docs/redis.md 7章）。
 *
 * <p>読めない知らせは、例外のまま返す。購読の部品（{@code RedisMessageListenerContainer}）が警告を記録して捨て、そのあとの知らせも受け取り続ける
 */
public class EventSubscriber implements MessageListener {

  private final JsonMapper json;
  private final Consumer<Envelope> deliver;

  public EventSubscriber(JsonMapper json, Consumer<Envelope> deliver) {
    this.json = json;
    this.deliver = deliver;
  }

  @Override
  public void onMessage(Message message, byte[] pattern) {
    deliver.accept(json.readValue(message.getBody(), Envelope.class));
  }
}
