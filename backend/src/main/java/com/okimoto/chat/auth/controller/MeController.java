package com.okimoto.chat.auth.controller;

import com.okimoto.chat.auth.service.AuthService;
import com.okimoto.chat.common.service.ApiException;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

/** 自分の情報（docs/api.md 2.1）。プロフィールの変更は段階1 の4本目 */
@RestController
public class MeController {

  private final AuthService auth;

  public MeController(AuthService auth) {
    this.auth = auth;
  }

  @GetMapping("/api/me")
  MeResponse me(Authentication authentication) {
    long userId = Long.parseLong(authentication.getName());
    return auth.me(userId)
        .map(MeResponse::of)
        .orElseThrow(() -> new ApiException(HttpStatus.UNAUTHORIZED, "UNAUTHENTICATED"));
  }
}
