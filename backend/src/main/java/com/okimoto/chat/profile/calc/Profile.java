package com.okimoto.chat.profile.calc;

import org.jspecify.annotations.Nullable;

/**
 * 人のプロフィール（docs/redis.md 6.1 でキャッシュするもの）
 *
 * @param username ユーザーID（変えられない）
 * @param avatarKey アバターの置き場所（S3 のキー）。なければ null。差し替えるたびに変わるので、アバターの版にも使う
 * @param deleted 退会しているか。退会した人の名前は、画面で「退会したユーザー」と出す（docs/database.md 3章）
 */
public record Profile(
    long id,
    String username,
    String displayName,
    String statusText,
    @Nullable String avatarKey,
    boolean deleted) {

  /** アバターの URL（docs/api.md 2.1）。なければ null。自分の情報・メンバー一覧・投稿と一緒に返す人で、同じ形にする */
  public @Nullable String avatarUrl() {
    if (avatarKey == null) {
      return null;
    }
    String version = avatarKey.substring(avatarKey.lastIndexOf('/') + 1);
    return "/api/users/" + id + "/avatar?v=" + version;
  }
}
