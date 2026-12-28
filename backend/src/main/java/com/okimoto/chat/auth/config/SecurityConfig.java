package com.okimoto.chat.auth.config;

import com.okimoto.chat.common.controller.Problems;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configurers.AbstractHttpConfigurer;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.csrf.CookieCsrfTokenRepository;
import org.springframework.security.web.csrf.CsrfException;
import org.springframework.security.web.csrf.CsrfTokenRequestAttributeHandler;
import org.springframework.security.web.savedrequest.NullRequestCache;

/**
 * 認証の設定（docs/api.md 1章）。ログイン・ログアウトは自分の API（{@code auth.controller.AuthController}）で行い、Spring
 * Security の仕組み（formLogin・logout）は使わない
 *
 * <ul>
 *   <li>本人は、ログインの状態（Spring Session）に入れた人の ID から決める（{@link SessionUserSecurityContextRepository}）
 *   <li>公開は {@code GET /api/health}、登録・ログイン（{@code POST /api/auth/signup}・{@code
 *       login}）、招待リンクの確認（{@code GET /api/invites/{token}}）だけ。ほかはログインが要り、ないときは 401 {@code
 *       UNAUTHENTICATED}（WebSocket の {@code /ws} も、つなぐ前に 401）
 *   <li>断るときの本文は、Controller の失敗と同じエラーの形（docs/api.md 1.1）にする。CSRF の値が違えば 403 {@code CSRF}
 *   <li>CSRF：Cookie {@code XSRF-TOKEN} の値を、変更する操作のヘッダー {@code X-XSRF-TOKEN} と STOMP の {@code
 *       CONNECT} にそのまま入れる（画面が Cookie から読めるよう、HttpOnly にしない）
 * </ul>
 */
@Configuration(proxyBeanMethods = false)
public class SecurityConfig {

  @Bean
  SecurityFilterChain securityFilterChain(
      HttpSecurity http, @Value("${server.servlet.session.cookie.secure}") boolean secureCookies)
      throws Exception {
    var csrfTokens = CookieCsrfTokenRepository.withHttpOnlyFalse();
    // ログインの Cookie と同じく、AWS では必ず Secure を付ける
    csrfTokens.setCookieCustomizer(cookie -> cookie.secure(secureCookies));
    // 値をそのまま比べる（画面に渡す値を毎回変える方式にしない。STOMP の CONNECT と同じ形にするため）
    var csrfHandler = new CsrfTokenRequestAttributeHandler();
    csrfHandler.setCsrfRequestAttributeName(null);
    http.csrf(csrf -> csrf.csrfTokenRepository(csrfTokens).csrfTokenRequestHandler(csrfHandler))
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
                // 招待リンクの確認（docs/api.md 2.2）。ログインしていなくても、名前とメンバーの数を見せる
                .requestMatchers(HttpMethod.GET, "/api/invites/*")
                .permitAll()
                .requestMatchers(HttpMethod.POST, "/api/auth/signup", "/api/auth/login")
                .permitAll()
                // エラーの転送先。ここを閉じると、ログインなしの 404 などが 401 になってしまう
                .requestMatchers("/error")
                .permitAll()
                .anyRequest()
                .authenticated())
        .exceptionHandling(handling ->
            handling
                .authenticationEntryPoint((request, response, e) ->
                    Problems.write(response, HttpStatus.UNAUTHORIZED, "UNAUTHENTICATED"))
                .accessDeniedHandler((request, response, e) ->
                    Problems.write(
                        response,
                        HttpStatus.FORBIDDEN,
                        e instanceof CsrfException ? "CSRF" : "FORBIDDEN")));
    return http.build();
  }

  /** パスワードのハッシュ（BCrypt。docs/tech-stack.md） */
  @Bean
  PasswordEncoder passwordEncoder() {
    return new BCryptPasswordEncoder();
  }
}
