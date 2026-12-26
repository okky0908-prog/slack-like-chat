package com.okimoto.chat.profile.calc;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;

/** 投稿と一緒に返す、人の表示（docs/api.md 3.1） */
class UserSummaryTest {

  @Test
  void 表示名と_版のついたアバターのURLを返す() {
    var profile = new Profile(7, "alice", "アリス", "", "avatars/7/abc", false);

    assertThat(UserSummary.of(profile))
        .isEqualTo(new UserSummary("アリス", "/api/users/7/avatar?v=abc", false));
  }

  @Test
  void AC_F04_5_退会した人の名前は_退会したユーザーにする() {
    // 退会すると、保存している表示名はユーザーID に戻る。それは出さない
    var profile = new Profile(7, "alice", "alice", "", null, true);

    assertThat(UserSummary.of(profile)).isEqualTo(new UserSummary("退会したユーザー", null, true));
  }
}
