package com.okimoto.chat.profile.controller;

import com.okimoto.chat.profile.calc.Profile;
import org.jspecify.annotations.Nullable;

/**
 * 自分の情報（docs/api.md 2.1）
 *
 * @param avatarUrl アバターの URL。なければ null（画面は表示名の1文字目を出す）。差し替えるたびに {@code v} が変わるので、ブラウザは古い画像を使わない
 */
public record MeResponse(
    long id, String username, String displayName, String statusText, @Nullable String avatarUrl) {

  public static MeResponse of(Profile profile) {
    return new MeResponse(
        profile.id(),
        profile.username(),
        profile.displayName(),
        profile.statusText(),
        avatarUrl(profile));
  }

  /** アバターの URL。ほかの人の一覧（メンバー一覧など）でも同じ形にする */
  public static @Nullable String avatarUrl(Profile profile) {
    String key = profile.avatarKey();
    if (key == null) {
      return null;
    }
    String version = key.substring(key.lastIndexOf('/') + 1);
    return "/api/users/" + profile.id() + "/avatar?v=" + version;
  }
}
