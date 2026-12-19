package com.okimoto.chat.common.service;

import com.okimoto.chat.common.calc.FieldError;
import java.time.Duration;
import java.util.List;
import org.jspecify.annotations.Nullable;
import org.springframework.http.HttpStatus;

/**
 * 画面に {@code code} つきで返す失敗（docs/api.md 1.1）。Controller の外へ投げると、{@code
 * common.controller.ApiExceptionHandler} が problem+json にする
 */
public class ApiException extends RuntimeException {

  private final HttpStatus status;
  private final String code;
  private final List<FieldError> errors;
  private final @Nullable Duration retryAfter;

  public ApiException(HttpStatus status, String code) {
    this(status, code, List.of());
  }

  public ApiException(HttpStatus status, String code, List<FieldError> errors) {
    this(status, code, errors, null);
  }

  private ApiException(
      HttpStatus status, String code, List<FieldError> errors, @Nullable Duration retryAfter) {
    super(code);
    this.status = status;
    this.code = code;
    this.errors = List.copyOf(errors);
    this.retryAfter = retryAfter;
  }

  /** あとどのくらいで試せるかを、応答の {@code Retry-After}（秒）で知らせる失敗 */
  public static ApiException retryAfter(HttpStatus status, String code, Duration retryAfter) {
    return new ApiException(status, code, List.of(), retryAfter);
  }

  /** 入力が決まりの外（400 {@code VALIDATION_ERROR}） */
  public static ApiException validation(List<FieldError> errors) {
    return new ApiException(HttpStatus.BAD_REQUEST, "VALIDATION_ERROR", errors);
  }

  public HttpStatus status() {
    return status;
  }

  public String code() {
    return code;
  }

  public List<FieldError> errors() {
    return errors;
  }

  /** {@code Retry-After} の秒数（切り上げ。0 秒と出して、すぐに試させないため）。知らせないなら null */
  public @Nullable Long retryAfterSeconds() {
    return retryAfter == null ? null : Math.max(1, (retryAfter.toMillis() + 999) / 1000);
  }
}
