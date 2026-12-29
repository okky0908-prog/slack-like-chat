package com.okimoto.chat.realtime.config;

import com.okimoto.chat.realtime.redis.EventPublisher;
import com.okimoto.chat.realtime.redis.EventSubscriber;
import com.okimoto.chat.realtime.repository.AudienceRepository;
import com.okimoto.chat.realtime.service.ChannelWatchdog;
import com.okimoto.chat.realtime.websocket.EventDelivery;
import com.okimoto.chat.realtime.websocket.ResyncNotifier;
import java.time.Clock;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.springframework.beans.factory.DisposableBean;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.data.redis.connection.RedisConnectionFactory;
import org.springframework.data.redis.listener.ChannelTopic;
import org.springframework.data.redis.listener.RedisMessageListenerContainer;
import org.springframework.messaging.simp.SimpMessagingTemplate;
import org.springframework.messaging.simp.user.SimpUserRegistry;
import tools.jackson.databind.json.JsonMapper;

/**
 * サーバーのあいだの知らせ（docs/redis.md 7章）。{@code chat:events} を購読し、届いた知らせを、このサーバーにつながっている人へ配る。
 *
 * <ul>
 *   <li>Spring Session も Redis の購読の部品を持つが、ログインの状態の通知（期限切れなど）と混ぜないように、別に持つ
 *   <li>会話・ワークスペース宛ての知らせは、配る直前に DB で今の宛先を確かめる（{@link EventDelivery}）
 *   <li>配る処理は1本のスレッドで、届いた順に行う。購読の部品の既定は、知らせ1件ごとに新しいスレッドで配るので、出した順に届く保証がない
 *   <li>購読の開始とつなぎ直し（失敗したら待ってやり直す）は、配る処理とは別のスレッドで行う。分けないと、待つあいだ配る処理が止まる
 *   <li>購読が済むたびに（Redis が戻って購読の部品がつなぎ直したときと、{@link ChannelWatchdog} がつなぎ直したとき）、つながっている接続すべてに {@code
 *       resync} を送る
 * </ul>
 */
@Configuration(proxyBeanMethods = false)
@EnableConfigurationProperties(RealtimeProperties.class)
public class RealtimeRedisConfig implements DisposableBean {

  private final ExecutorService dispatcher =
      Executors.newSingleThreadExecutor(Thread.ofVirtual().name("realtime-events").factory());
  private final ExecutorService subscription =
      Executors.newSingleThreadExecutor(Thread.ofVirtual().name("realtime-subscription").factory());

  @Bean
  RedisMessageListenerContainer realtimeEventListenerContainer(
      RedisConnectionFactory connectionFactory,
      JsonMapper json,
      ObjectProvider<SimpMessagingTemplate> messaging,
      ObjectProvider<SimpUserRegistry> users,
      AudienceRepository audience,
      ChannelWatchdog watchdog) {
    var delivery = new EventDelivery(messaging, users, audience, json);
    var container = new RedisMessageListenerContainer();
    container.setConnectionFactory(connectionFactory);
    container.setTaskExecutor(dispatcher);
    container.setSubscriptionExecutor(subscription);
    container.addMessageListener(
        new EventSubscriber(
            json,
            envelope -> {
              watchdog.observe(envelope);
              delivery.accept(envelope);
            },
            new ResyncNotifier(messaging, users)),
        new ChannelTopic(EventPublisher.CHANNEL));
    return container;
  }

  /** 購読の部品は、つなぎ直すときに受け取る（購読の部品がこの見張りを使うので、作るときには受け取れない） */
  @Bean
  ChannelWatchdog channelWatchdog(
      EventPublisher publisher,
      RealtimeProperties properties,
      @Qualifier("realtimeEventListenerContainer")
          ObjectProvider<RedisMessageListenerContainer> container) {
    return new ChannelWatchdog(
        UUID.randomUUID().toString(),
        serverId -> publisher.publish(ChannelWatchdog.pingEnvelope(serverId)),
        () -> {
          var listener = container.getObject();
          listener.stop();
          listener.start();
        },
        Clock.systemUTC(),
        properties.pingInterval(),
        properties.pingTimeout());
  }

  /** 購読の部品が止まったあとに呼ばれる */
  @Override
  public void destroy() {
    dispatcher.shutdown();
    subscription.shutdown();
  }
}
