package com.okimoto.chat.realtime.redis;

import java.time.Clock;
import java.util.Collection;
import java.util.List;
import java.util.Map;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.stereotype.Component;
import tools.jackson.databind.json.JsonMapper;

/**
 * 知らせを {@code chat:events} に出す（docs/redis.md 7章）。出したサーバーも、ほかのサーバーと同じく Redis から受け取ってから配る（{@link
 * EventSubscriber}）。道を1つにして、1台でも2台でも同じ動きにするため。
 *
 * <ul>
 *   <li>保存したものの知らせは、確定したあと（{@code transactionResult} から戻ったあと）に出す。取り消された変更を知らせないため
 *   <li>知らせを出せなくても（Redis の障害）、例外を投げずに記録だけを残す。操作は成功にし、届かなかった分は画面の取りこぼしの確認で補う（F-40）
 * </ul>
 */
@Component
public class EventPublisher {

  /** 知らせの通り道。会話ごとに分けず、1本にする */
  public static final String CHANNEL = "chat:events";

  private static final Logger log = LoggerFactory.getLogger(EventPublisher.class);

  private final StringRedisTemplate redis;
  private final JsonMapper json;
  private final Clock clock;

  public EventPublisher(StringRedisTemplate redis, JsonMapper json, Clock clock) {
    this.redis = redis;
    this.json = json;
    this.clock = clock;
  }

  /** この人たちに、知らせを出す */
  public void publish(Collection<Long> userIds, String type, Map<String, ?> data) {
    publish(new Envelope(List.copyOf(userIds), type, Map.copyOf(data)));
  }

  /** この会話を、配る時点で見られる人に、知らせを出す */
  public void publishToConversation(long conversationId, String type, Map<String, ?> data) {
    publish(Envelope.toConversation(conversationId, type, data));
  }

  /** このワークスペースの、配る時点のメンバーに、知らせを出す */
  public void publishToWorkspace(long workspaceId, String type, Map<String, ?> data) {
    publish(Envelope.toWorkspace(workspaceId, type, data));
  }

  /** 知らせを、出した時刻を入れて出す。出せなければ例外を投げる（出せたかを知りたい見張り {@code ChannelWatchdog} が使う） */
  public void send(Envelope envelope) {
    redis.convertAndSend(CHANNEL, json.writeValueAsString(envelope.publishedAt(clock.millis())));
  }

  /** 知らせを出す。出せなくても、例外を投げずに記録だけを残す */
  public void publish(Envelope envelope) {
    try {
      send(envelope);
    } catch (RuntimeException e) {
      log.warn("知らせを出せなかった（type={}）。画面の取りこぼしの確認で補う", envelope.type(), e);
    }
  }
}
