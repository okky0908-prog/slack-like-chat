package com.okimoto.chat.profile.controller;

import com.okimoto.chat.common.service.ApiException;
import com.okimoto.chat.profile.calc.Profile;
import com.okimoto.chat.profile.service.ProfileService;
import org.jspecify.annotations.Nullable;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;

/** 自分の情報とプロフィールの変更（docs/api.md 2.1） */
@RestController
public class MeController {

  private final ProfileService profiles;

  public MeController(ProfileService profiles) {
    this.profiles = profiles;
  }

  @GetMapping("/api/me")
  MeResponse me(Authentication authentication) {
    // 退会したかは DB で見る（キャッシュが古いままでも、退会した人を通さない）。画面を開くたびの1回なので、DB で足りる
    return profiles
        .current(userId(authentication))
        .filter(profile -> !profile.deleted())
        .map(MeResponse::of)
        .orElseThrow(MeController::unauthenticated);
  }

  /** 送った項目だけを変える */
  @PatchMapping("/api/me")
  MeResponse update(@RequestBody ProfileUpdate body, Authentication authentication) {
    Profile updated =
        profiles.update(userId(authentication), body.displayName(), body.statusText());
    return MeResponse.of(updated);
  }

  private static long userId(Authentication authentication) {
    return Long.parseLong(authentication.getName());
  }

  /** ログインの状態が残っていても、退会していれば使えない */
  private static ApiException unauthenticated() {
    return new ApiException(HttpStatus.UNAUTHORIZED, "UNAUTHENTICATED");
  }

  record ProfileUpdate(@Nullable String displayName, @Nullable String statusText) {}
}
