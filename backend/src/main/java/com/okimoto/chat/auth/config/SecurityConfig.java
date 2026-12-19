package com.okimoto.chat.auth.config;

import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configurers.AbstractHttpConfigurer;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.authentication.HttpStatusEntryPoint;
import org.springframework.security.web.csrf.CookieCsrfTokenRepository;
import org.springframework.security.web.csrf.CsrfTokenRequestAttributeHandler;
import org.springframework.security.web.savedrequest.NullRequestCache;

/**
 * 認証の設定（docs/api.md 1章）。段階0 では、WebSocket のつなぎ方（4.1）に要る最小の形にする。ログイン・ログアウトの API と、エラーの形（1.1）は段階1
 *
 * <ul>
 *   <li>本人は、ログインの状態（Spring Session）に入れた人の ID から決める（{@link SessionUserSecurityContextRepository}）
 *   <li>公開は {@code GET /api/health} だけ。ほかはログインが要り、ないときは 401（WebSocket の {@code /ws} も、つなぐ前に 401）
 *   <li>CSRF：Cookie {@code XSRF-TOKEN} の値を、変更する操作のヘッダー {@code X-XSRF-TOKEN} と STOMP の {@code
 *       CONNECT} にそのまま入れる（画面が Cookie から読めるよう、HttpOnly にしない）
 * </ul>
 */
@Configuration(proxyBeanMethods = false)
public class SecurityConfig {

  @Bean
  SecurityFilterChain securityFilterChain(HttpSecurity http) throws Exception {
    // 値をそのまま比べる（画面に渡す値を毎回変える方式にしない。STOMP の CONNECT と同じ形にするため）
    var csrfHandler = new CsrfTokenRequestAttributeHandler();
    csrfHandler.setCsrfRequestAttributeName(null);
    http.csrf(csrf ->
            csrf.csrfTokenRepository(CookieCsrfTokenRepository.withHttpOnlyFalse())
                .csrfTokenRequestHandler(csrfHandler))
        .securityContext(context ->
            context.securityContextRepository(new SessionUserSecurityContextRepository()))
        // ログインしていないときに、元の URL を覚えるためのログインの状態を作らない
        .requestCache(cache -> cache.requestCache(new NullRequestCache()))
        .formLogin(AbstractHttpConfigurer::disable)
        .httpBasic(AbstractHttpConfigurer::disable)
        .logout(AbstractHttpConfigurer::disable)
        .authorizeHttpRequests(auth ->
            auth.requestMatchers(HttpMethod.GET, "/api/health")
                .permitAll()
                // エラーの転送先。ここを閉じると、ログインなしの 404 などが 401 になってしまう
                .requestMatchers("/error")
                .permitAll()
                .anyRequest()
                .authenticated())
        .exceptionHandling(handling ->
            handling.authenticationEntryPoint(new HttpStatusEntryPoint(HttpStatus.UNAUTHORIZED)));
    return http.build();
  }
}
