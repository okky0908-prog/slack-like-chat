package com.okimoto.chat.common.config;

import com.okimoto.chat.common.controller.Problems;
import io.lettuce.core.RedisException;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import org.jspecify.annotations.Nullable;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.data.redis.RedisConnectionFailureException;
import org.springframework.http.HttpStatus;
import org.springframework.web.filter.OncePerRequestFilter;

/**
 * Redis が使えなくて失敗したリクエストに、503 {@code UNAVAILABLE} を返す（docs/api.md 1.1、docs/non-functional.md 5.1）。
 *
 * <p>ログインの状態は Controller より手前で読むので、{@code ApiExceptionHandler} では受けられない。ここで受けないと、Tomcat がエラーの画面を
 * 作り直すときに「ログインしていない」と見なして 401 になり、画面がログインに移ってしまう。Spring Session より前に動かす（{@link CommonWebConfig}）
 */
public class RedisDownFilter extends OncePerRequestFilter {

  private static final Logger log = LoggerFactory.getLogger(RedisDownFilter.class);

  @Override
  protected void doFilterInternal(
      HttpServletRequest request, HttpServletResponse response, FilterChain chain)
      throws ServletException, IOException {
    try {
      chain.doFilter(request, response);
    } catch (ServletException | RuntimeException e) {
      if (!isRedisDown(e) || response.isCommitted()) {
        throw e;
      }
      log.warn("Redis が使えないので 503 を返す（{} {}）", request.getMethod(), request.getRequestURI(), e);
      response.resetBuffer();
      Problems.write(response, HttpStatus.SERVICE_UNAVAILABLE, "UNAVAILABLE");
    }
  }

  /** 原因をたどって、Redis につながらない・応えないかを見る（DB の失敗と分けるため、Spring の共通の例外では見ない） */
  private static boolean isRedisDown(@Nullable Throwable e) {
    for (Throwable cause = e; cause != null; cause = cause.getCause()) {
      if (cause instanceof RedisConnectionFailureException || cause instanceof RedisException) {
        return true;
      }
    }
    return false;
  }
}
