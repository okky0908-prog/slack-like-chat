package com.okimoto.chat.common.config;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.util.UUID;
import org.slf4j.MDC;
import org.springframework.web.filter.OncePerRequestFilter;

/**
 * リクエストごとの ID（docs/api.md 1.1 の {@code requestId}）。ログ（ECS の JSON は MDC の値も出す）とエラーの応答の両方に入れ、
 * 画面で起きた失敗をサーバーのログから探せるようにする。Spring Security より前に動かす（{@link CommonWebConfig}）
 */
public class RequestIdFilter extends OncePerRequestFilter {

  public static final String MDC_KEY = "requestId";

  @Override
  protected void doFilterInternal(
      HttpServletRequest request, HttpServletResponse response, FilterChain chain)
      throws ServletException, IOException {
    MDC.put(MDC_KEY, UUID.randomUUID().toString());
    try {
      chain.doFilter(request, response);
    } finally {
      MDC.remove(MDC_KEY);
    }
  }
}
