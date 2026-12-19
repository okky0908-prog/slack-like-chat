package com.okimoto.chat.realtime.redis;

import java.util.Collection;
import java.util.List;
import java.util.Map;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.stereotype.Component;
import tools.jackson.databind.json.JsonMapper;

/**
 * 知らせを {@code chat:events} に出す（docs/redis.md 7章）。出したサーバーも、ほかのサーバーと同じく Redis から受け取ってから配る（{@link
 * EventSubscriber}）。道を1つにして、1台でも2台でも同じ動きにするため
 */
@Component
public class EventPublisher {

  /** 知らせの通り道。会話ごとに分けず、1本にする */
  public static final String CHANNEL = "chat:events";

  private final StringRedisTemplate redis;
  private final JsonMapper json;

  public EventPublisher(StringRedisTemplate redis, JsonMapper json) {
    this.redis = redis;
    this.json = json;
  }

  /** この人たちに、知らせを出す */
  public void publish(Collection<Long> userIds, String type, Map<String, ?> data) {
    publish(new Envelope(List.copyOf(userIds), type, Map.copyOf(data)));
  }

  /** 知らせを、形のまま出す */
  public void publish(Envelope envelope) {
    redis.convertAndSend(CHANNEL, json.writeValueAsString(envelope));
  }
}
