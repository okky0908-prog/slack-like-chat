package com.okimoto.chat.profile.controller;

import com.okimoto.chat.profile.service.AvatarService;
import java.io.IOException;
import java.time.Duration;
import org.jspecify.annotations.Nullable;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;

/** アバターを付ける・外す・見る（docs/api.md 2.1） */
@RestController
public class AvatarController {

  /** 転送先（署名付き URL。15分で切れる）を、ブラウザが使い回してよい時間。期限より短くする */
  static final Duration REDIRECT_CACHE = Duration.ofMinutes(10);

  private final AvatarService avatars;

  public AvatarController(AvatarService avatars) {
    this.avatars = avatars;
  }

  /** 項目 {@code file} で送る。中身で形式を確かめる */
  @PutMapping(path = "/api/me/avatar", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
  MeResponse upload(
      @RequestParam(name = "file", required = false) @Nullable MultipartFile file,
      Authentication authentication)
      throws IOException {
    byte[] content = file == null ? null : file.getBytes();
    return MeResponse.of(avatars.upload(userId(authentication), content));
  }

  @DeleteMapping("/api/me/avatar")
  MeResponse remove(Authentication authentication) {
    return MeResponse.of(avatars.remove(userId(authentication)));
  }

  /** 署名付き URL へ転送する。画面は {@code MeResponse.avatarUrl}（版を付けた URL）を使う */
  @GetMapping("/api/users/{userId}/avatar")
  ResponseEntity<Void> avatar(@PathVariable long userId, Authentication authentication) {
    return ResponseEntity.status(HttpStatus.FOUND)
        .location(avatars.link(userId(authentication), userId))
        .cacheControl(CacheControl.maxAge(REDIRECT_CACHE).cachePrivate())
        .build();
  }

  private static long userId(Authentication authentication) {
    return Long.parseLong(authentication.getName());
  }
}
