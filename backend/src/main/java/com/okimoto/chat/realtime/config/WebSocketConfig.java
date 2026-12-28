package com.okimoto.chat.realtime.config;

import com.okimoto.chat.realtime.websocket.ConnectionRegistry;
import com.okimoto.chat.realtime.websocket.ConnectionTrackingHandler;
import com.okimoto.chat.realtime.websocket.ReadyNotifier;
import com.okimoto.chat.realtime.websocket.RealtimeStats;
import java.time.Clock;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Lazy;
import org.springframework.messaging.simp.SimpMessagingTemplate;
import org.springframework.messaging.simp.config.ChannelRegistration;
import org.springframework.messaging.simp.config.MessageBrokerRegistry;
import org.springframework.scheduling.TaskScheduler;
import org.springframework.web.socket.config.annotation.EnableWebSocketMessageBroker;
import org.springframework.web.socket.config.annotation.StompEndpointRegistry;
import org.springframework.web.socket.config.annotation.WebSocketMessageBrokerConfigurer;
import org.springframework.web.socket.config.annotation.WebSocketTransportRegistration;
import org.springframework.web.socket.server.support.HttpSessionHandshakeInterceptor;

/**
 * STOMP の受け口（docs/api.md 4章、docs/tech-stack.md 2.1）。
 *
 * <ul>
 *   <li>{@code /ws} に、ブラウザの WebSocket で直接つなぐ（SockJS は使わない）。接続元はこのアプリの画面だけ（違えば 403）
 *   <li>画面が購読できるのは本人宛ての {@code /user/queue/events} だけ、送れるのは {@code /app/typing} だけ（{@link
 *       WebSocketSecurityConfig}）
 *   <li>サーバー間の配信は簡易ブローカーを使わず、Redis Pub/Sub で行う（{@link
 *       RealtimeRedisConfig}）。簡易ブローカーは、このサーバーの中で本人の接続へ届けるだけに使う
 * </ul>
 */
@Configuration(proxyBeanMethods = false)
@EnableWebSocketMessageBroker
@EnableConfigurationProperties(WebSocketProperties.class)
public class WebSocketConfig implements WebSocketMessageBrokerConfigurer {

  private final WebSocketProperties properties;
  private final ConnectionRegistry registry;
  private final ObjectProvider<SimpMessagingTemplate> messaging;
  private final TaskScheduler brokerScheduler;
  private final RealtimeStats stats;

  public WebSocketConfig(
      WebSocketProperties properties,
      ConnectionRegistry registry,
      ObjectProvider<SimpMessagingTemplate> messaging,
      @Lazy TaskScheduler messageBrokerTaskScheduler,
      RealtimeStats stats) {
    this.properties = properties;
    this.registry = registry;
    this.messaging = messaging;
    this.brokerScheduler = messageBrokerTaskScheduler;
    this.stats = stats;
  }

  @Override
  public void registerStompEndpoints(StompEndpointRegistry endpoints) {
    endpoints
        .addEndpoint("/ws")
        .setAllowedOrigins(properties.allowedOrigins().toArray(String[]::new))
        // つないだときのログインの状態の ID を、WebSocket の接続に覚える（ログインが消えたら閉じるため）
        .addInterceptors(new HttpSessionHandshakeInterceptor());
  }

  @Override
  public void configureMessageBroker(MessageBrokerRegistry broker) {
    long heartbeat = properties.heartbeat().toMillis();
    broker
        .enableSimpleBroker("/queue")
        .setHeartbeatValue(new long[] {heartbeat, heartbeat})
        .setTaskScheduler(brokerScheduler);
    broker.setApplicationDestinationPrefixes("/app");
    broker.setUserDestinationPrefix("/user");
    // 同じ接続へは、送った順に届ける（ready のあとの知らせが、ready より先に届かないように）
    broker.setPreservePublishOrder(true);
  }

  @Override
  public void configureClientInboundChannel(ChannelRegistration registration) {
    registration.interceptors(new ReadyNotifier(messaging));
  }

  /** 画面への送信が終わるたびに、かかった時間を記録する */
  @Override
  public void configureClientOutboundChannel(ChannelRegistration registration) {
    registration.interceptors(stats);
  }

  @Override
  public void configureWebSocketTransport(WebSocketTransportRegistration transport) {
    // 画面から届くのは、CONNECT・購読・入力中だけ（docs/api.md 4.2）
    transport.setMessageSizeLimit(1024);
    transport.addDecoratorFactory(handler -> new ConnectionTrackingHandler(handler, registry));
  }

  /** 接続の一覧。何も届かない接続を、決まった間隔で確かめて切る */
  @Configuration(proxyBeanMethods = false)
  static class Registry {

    /** STOMP の時計（messageBrokerTaskScheduler）は使わない。STOMP の設定がこの一覧を使うので、作る順番が循環するため */
    @Bean(destroyMethod = "stopIdleCheck")
    ConnectionRegistry connectionRegistry(WebSocketProperties properties) {
      var registry = new ConnectionRegistry(properties.idleTimeout(), Clock.systemUTC());
      registry.startIdleCheck(properties.idleCheckInterval());
      return registry;
    }
  }
}
