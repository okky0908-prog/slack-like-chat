package com.okimoto.chat.realtime.config;

import com.okimoto.chat.realtime.redis.EventPublisher;
import com.okimoto.chat.realtime.redis.EventSubscriber;
import com.okimoto.chat.realtime.websocket.EventDelivery;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.springframework.beans.factory.DisposableBean;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.data.redis.connection.RedisConnectionFactory;
import org.springframework.data.redis.listener.ChannelTopic;
import org.springframework.data.redis.listener.RedisMessageListenerContainer;
import org.springframework.messaging.simp.SimpMessagingTemplate;
import tools.jackson.databind.json.JsonMapper;

/**
 * サーバーのあいだの知らせ（docs/redis.md 7章）。{@code chat:events} を購読し、届いた知らせを、このサーバーにつながっている人へ配る。
 *
 * <ul>
 *   <li>Spring Session も Redis の購読の部品を持つが、ログインの状態の通知（期限切れなど）と混ぜないように、別に持つ
 *   <li>配る処理は1本のスレッドで、届いた順に行う。購読の部品の既定は、知らせ1件ごとに新しいスレッドで配るので、出した順に届く保証がない
 * </ul>
 */
@Configuration(proxyBeanMethods = false)
public class RealtimeRedisConfig implements DisposableBean {

  private final ExecutorService dispatcher =
      Executors.newSingleThreadExecutor(Thread.ofVirtual().name("realtime-events").factory());

  @Bean
  RedisMessageListenerContainer realtimeEventListenerContainer(
      RedisConnectionFactory connectionFactory,
      JsonMapper json,
      ObjectProvider<SimpMessagingTemplate> messaging) {
    var container = new RedisMessageListenerContainer();
    container.setConnectionFactory(connectionFactory);
    container.setTaskExecutor(dispatcher);
    container.addMessageListener(
        new EventSubscriber(json, new EventDelivery(messaging)),
        new ChannelTopic(EventPublisher.CHANNEL));
    return container;
  }

  /** 購読の部品が止まったあとに呼ばれる */
  @Override
  public void destroy() {
    dispatcher.shutdown();
  }
}
