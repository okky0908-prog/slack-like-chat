package com.okimoto.chat.auth.controller;

import com.okimoto.chat.auth.service.AccountService;
import com.okimoto.chat.auth.service.AccountService.WithdrawalCheck;
import jakarta.servlet.http.HttpServletRequest;
import org.jspecify.annotations.Nullable;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;

/** パスワードの変更と退会（docs/api.md 2.1） */
@RestController
public class AccountController {

  private final AccountService accounts;

  public AccountController(AccountService accounts) {
    this.accounts = accounts;
  }

  /** パスワードを変える。このブラウザは使い続けられ、ほかのブラウザはログアウトする */
  @PutMapping("/api/me/password")
  ResponseEntity<Void> changePassword(
      @RequestBody PasswordChange body, Authentication authentication, HttpServletRequest request) {
    // ログインしているので、ログインの状態は必ずある
    String sessionId = request.getSession().getId();
    accounts.changePassword(
        userId(authentication), body.currentPassword(), body.newPassword(), sessionId);
    return ResponseEntity.noContent().build();
  }

  /** 退会の前の確認。オーナーのワークスペースを返す */
  @GetMapping("/api/me/withdrawal")
  WithdrawalCheck withdrawalCheck(Authentication authentication) {
    return accounts.withdrawalCheck(userId(authentication));
  }

  /** 退会する。このブラウザもログアウトする */
  @PostMapping("/api/me/withdrawal")
  ResponseEntity<Void> withdraw(
      @RequestBody Withdrawal body, Authentication authentication, HttpServletRequest request) {
    accounts.withdraw(userId(authentication), body.password());
    LoginSessions.end(request);
    return ResponseEntity.noContent().build();
  }

  private static long userId(Authentication authentication) {
    return Long.parseLong(authentication.getName());
  }

  record PasswordChange(@Nullable String currentPassword, @Nullable String newPassword) {}

  record Withdrawal(@Nullable String password) {}
}
