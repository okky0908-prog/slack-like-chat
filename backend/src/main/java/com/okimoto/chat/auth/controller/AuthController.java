package com.okimoto.chat.auth.controller;

import com.okimoto.chat.auth.service.AuthService;
import com.okimoto.chat.profile.controller.MeResponse;
import com.okimoto.chat.profile.service.ProfileService;
import jakarta.servlet.http.HttpServletRequest;
import org.jspecify.annotations.Nullable;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** 登録・ログイン・ログアウト（docs/api.md 2.1） */
@RestController
@RequestMapping("/api/auth")
public class AuthController {

  private final AuthService auth;
  private final ProfileService profiles;

  public AuthController(AuthService auth, ProfileService profiles) {
    this.auth = auth;
    this.profiles = profiles;
  }

  /** 登録して、ログインした状態にする（公開） */
  @PostMapping("/signup")
  ResponseEntity<MeResponse> signup(
      @RequestBody Credentials credentials, HttpServletRequest request) {
    long userId = auth.signup(credentials.username(), credentials.password());
    LoginSessions.start(request, userId);
    return ResponseEntity.status(HttpStatus.CREATED).body(me(userId));
  }

  /** ログイン（公開） */
  @PostMapping("/login")
  MeResponse login(@RequestBody Credentials credentials, HttpServletRequest request) {
    long userId = auth.login(credentials.username(), credentials.password());
    LoginSessions.start(request, userId);
    return me(userId);
  }

  /** 登録・ログインしたばかりの人なので、必ずある */
  private MeResponse me(long userId) {
    return MeResponse.of(profiles.profile(userId).orElseThrow());
  }

  /** このブラウザだけログアウトする */
  @PostMapping("/logout")
  ResponseEntity<Void> logout(HttpServletRequest request) {
    LoginSessions.end(request);
    return ResponseEntity.noContent().build();
  }

  /** 登録・ログインの本文。項目がなければ null（入力の決まりで断る） */
  record Credentials(@Nullable String username, @Nullable String password) {}
}
