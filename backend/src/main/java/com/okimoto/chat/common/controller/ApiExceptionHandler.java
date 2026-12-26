package com.okimoto.chat.common.controller;

import com.okimoto.chat.common.calc.FieldError;
import com.okimoto.chat.common.service.ApiException;
import java.util.List;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;
import org.springframework.web.multipart.MaxUploadSizeExceededException;

/** Controller から出た失敗を、エラーの形（docs/api.md 1.1）にする */
@RestControllerAdvice
public class ApiExceptionHandler {

  @ExceptionHandler(ApiException.class)
  ResponseEntity<ProblemDetail> handle(ApiException e) {
    ResponseEntity<ProblemDetail> response = Problems.response(e.status(), e.code(), e.errors());
    Long retryAfter = e.retryAfterSeconds();
    if (retryAfter == null) {
      return response;
    }
    return ResponseEntity.status(response.getStatusCode())
        .headers(response.getHeaders())
        .header(HttpHeaders.RETRY_AFTER, String.valueOf(retryAfter))
        .body(response.getBody());
  }

  /** 送ったファイルが上限（application.yml の spring.servlet.multipart）を超えた */
  @ExceptionHandler(MaxUploadSizeExceededException.class)
  ResponseEntity<ProblemDetail> tooLarge(MaxUploadSizeExceededException e) {
    return Problems.response(
        HttpStatus.BAD_REQUEST, "VALIDATION_ERROR", List.of(new FieldError("file", "TOO_LARGE")));
  }

  /** URL の中の番号（{@code ?before=} など）が、数字として読めない */
  @ExceptionHandler(MethodArgumentTypeMismatchException.class)
  ResponseEntity<ProblemDetail> wrongType(MethodArgumentTypeMismatchException e) {
    return Problems.response(
        HttpStatus.BAD_REQUEST,
        "VALIDATION_ERROR",
        List.of(new FieldError(e.getName(), "INVALID_FORMAT")));
  }

  /** 本文がない、JSON として読めない */
  @ExceptionHandler(HttpMessageNotReadableException.class)
  ResponseEntity<ProblemDetail> unreadable(HttpMessageNotReadableException e) {
    return Problems.response(HttpStatus.BAD_REQUEST, "VALIDATION_ERROR", List.of());
  }
}
