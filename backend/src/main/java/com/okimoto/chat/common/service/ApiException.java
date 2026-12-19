package com.okimoto.chat.common.service;

import com.okimoto.chat.common.calc.FieldError;
import java.util.List;
import org.springframework.http.HttpStatus;

/**
 * 画面に {@code code} つきで返す失敗（docs/api.md 1.1）。Controller の外へ投げると、{@code
 * common.controller.ApiExceptionHandler} が problem+json にする
 */
public class ApiException extends RuntimeException {

  private final HttpStatus status;
  private final String code;
  private final List<FieldError> errors;

  public ApiException(HttpStatus status, String code) {
    this(status, code, List.of());
  }

  public ApiException(HttpStatus status, String code, List<FieldError> errors) {
    super(code);
    this.status = status;
    this.code = code;
    this.errors = List.copyOf(errors);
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
}
