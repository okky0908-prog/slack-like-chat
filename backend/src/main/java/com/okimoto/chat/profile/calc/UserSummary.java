package com.okimoto.chat.profile.calc;

import org.jspecify.annotations.Nullable;

/**
 * 投稿などと一緒に返す、人の表示（docs/api.md 3.1 の {@code users}）
 *
 * @param displayName 表示名。退会した人は「退会したユーザー」（保存はせず、返すときに付ける。docs/database.md 3章）
 * @param avatarUrl アバターの URL。なければ null
 * @param deleted 退会しているか
 */
public record UserSummary(String displayName, @Nullable String avatarUrl, boolean deleted) {

  private static final String DELETED_NAME = "退会したユーザー";

  /** 退会した人の表示 */
  public static final UserSummary DELETED = new UserSummary(DELETED_NAME, null, true);

  public static UserSummary of(Profile profile) {
    return new UserSummary(
        profile.deleted() ? DELETED_NAME : profile.displayName(),
        profile.avatarUrl(),
        profile.deleted());
  }
}
