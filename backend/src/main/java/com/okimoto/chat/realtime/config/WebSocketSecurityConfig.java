package com.okimoto.chat.realtime.config;

import com.okimoto.chat.realtime.websocket.ReadyNotifier;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.messaging.Message;
import org.springframework.messaging.support.ChannelInterceptor;
import org.springframework.security.authorization.AuthorizationManager;
import org.springframework.security.config.annotation.web.socket.EnableWebSocketSecurity;
import org.springframework.security.messaging.access.intercept.MessageMatcherDelegatingAuthorizationManager;
import org.springframework.security.messaging.web.csrf.CsrfChannelInterceptor;

/**
 * STOMP の認可と CSRF（docs/api.md 4.1）。許していない購読・送信は拒み、STOMP の ERROR を返して切る。
 *
 * <p>つなぐ前（HTTP）の確かめは、ログインが {@code SecurityConfig}、接続元が {@link WebSocketConfig}
 */
@Configuration(proxyBeanMethods = false)
@EnableWebSocketSecurity
public class WebSocketSecurityConfig {

  @Bean
  AuthorizationManager<Message<?>> messageAuthorizationManager(
      MessageMatcherDelegatingAuthorizationManager.Builder messages) {
    return messages
        // CONNECT・心拍・UNSUBSCRIBE・DISCONNECT（宛先がないもの）
        .nullDestMatcher()
        .authenticated()
        .simpSubscribeDestMatchers(ReadyNotifier.EVENTS)
        .authenticated()
        // 画面から送れるのは入力中だけ。参加している場所かは、typing.service.TypingService が確かめる
        .simpMessageDestMatchers("/app/typing")
        .authenticated()
        .anyMessage()
        .denyAll()
        .build();
  }

  /**
   * CONNECT の CSRF の確かめ。ヘッダー {@code X-XSRF-TOKEN} の値を、Cookie {@code XSRF-TOKEN} の値とそのまま比べる（REST
   * と同じ形）。既定の部品は、画面に渡す値を毎回変える方式（XOR）で比べるので、この名前の部品で置き換える
   */
  @Bean
  ChannelInterceptor csrfChannelInterceptor() {
    return new CsrfChannelInterceptor();
  }
}
