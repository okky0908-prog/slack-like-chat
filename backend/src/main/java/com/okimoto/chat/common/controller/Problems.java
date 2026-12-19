package com.okimoto.chat.common.controller;

import com.okimoto.chat.common.calc.FieldError;
import com.okimoto.chat.common.config.RequestIdFilter;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.slf4j.MDC;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ProblemDetail;
import org.springframework.http.ResponseEntity;
import tools.jackson.databind.json.JsonMapper;

/**
 * エラーの応答（docs/api.md 1.1）。{@code application/problem+json} に、画面が見分ける {@code code}、項目ごとの {@code
 * errors}、ログと突き合わせる {@code requestId} を入れる。
 *
 * <p>Controller の中の失敗（{@link ApiExceptionHandler}）と、Controller に届く前に Spring Security
 * が断るとき（401・403）の両方で使い、形をそろえる
 */
public final class Problems {

  private static final JsonMapper JSON = JsonMapper.builder().build();

  private Problems() {}

  public static ProblemDetail of(HttpStatus status, String code, List<FieldError> errors) {
    ProblemDetail problem = ProblemDetail.forStatus(status);
    problem.setProperty("code", code);
    if (!errors.isEmpty()) {
      problem.setProperty("errors", errors);
    }
    problem.setProperty("requestId", MDC.get(RequestIdFilter.MDC_KEY));
    return problem;
  }

  public static ResponseEntity<ProblemDetail> response(
      HttpStatus status, String code, List<FieldError> errors) {
    return ResponseEntity.status(status)
        .contentType(MediaType.APPLICATION_PROBLEM_JSON)
        .body(of(status, code, errors));
  }

  /** Controller の外（Spring Security のフィルター）から、同じ形で書く */
  public static void write(HttpServletResponse response, HttpStatus status, String code)
      throws IOException {
    response.setStatus(status.value());
    response.setContentType(MediaType.APPLICATION_PROBLEM_JSON_VALUE);
    // Spring の JSON の設定（ProblemDetail の追加の項目を平らにする仕組み）を通らないので、平らな形にしてから書く
    ProblemDetail problem = of(status, code, List.of());
    Map<String, Object> body = new LinkedHashMap<>();
    // type は既定（about:blank）のとき null で、Controller の応答と同じく省く
    if (problem.getType() != null) {
      body.put("type", problem.getType().toString());
    }
    body.put("title", problem.getTitle());
    body.put("status", problem.getStatus());
    if (problem.getProperties() != null) {
      body.putAll(problem.getProperties());
    }
    JSON.writeValue(response.getOutputStream(), body);
  }
}
