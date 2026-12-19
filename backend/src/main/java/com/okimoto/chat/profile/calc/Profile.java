package com.okimoto.chat.profile.calc;

/**
 * 人のプロフィール（docs/redis.md 6.1 でキャッシュするもの）。アバターは段階1 の5本目で足す
 *
 * @param username ユーザーID（変えられない）
 * @param deleted 退会しているか。退会した人の名前は、画面で「退会したユーザー」と出す（docs/database.md 3章）
 */
public record Profile(
    long id, String username, String displayName, String statusText, boolean deleted) {}
