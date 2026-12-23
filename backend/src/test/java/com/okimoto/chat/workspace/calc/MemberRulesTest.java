package com.okimoto.chat.workspace.calc;

import static org.assertj.core.api.Assertions.assertThat;

import com.okimoto.chat.profile.calc.Profile;
import java.util.List;
import org.junit.jupiter.api.Test;

class MemberRulesTest {

  private static Member member(long id, String displayName, boolean owner) {
    return new Member(new Profile(id, "u" + id, displayName, "", null, false), owner);
  }

  private static List<Long> ids(List<Member> members) {
    return members.stream().map(member -> member.profile().id()).toList();
  }

  @Test
  void AC_F14_1_オーナーが先頭で_表示名がオーナーより前の人がいても先頭のまま() {
    List<Member> sorted = MemberRules.sorted(List.of(member(1, "あ", false), member(2, "ん", true)));

    assertThat(ids(sorted)).containsExactly(2L, 1L);
  }

  @Test
  void AC_F14_1_オーナーのあとは_大文字と小文字を区別しない辞書の順で_英字はかなより前() {
    List<Member> sorted =
        MemberRules.sorted(
            List.of(
                member(1, "べ", false),
                member(2, "Beta", false),
                member(3, "あ", false),
                member(4, "alpha", false)));

    assertThat(ids(sorted)).containsExactly(4L, 2L, 3L, 1L);
  }

  @Test
  void AC_F14_1_大文字と小文字や_ひらがなとカタカナだけが違う表示名は同じとみなし_IDの順() {
    List<Member> sorted =
        MemberRules.sorted(
            List.of(
                member(1, "Alpha", false),
                member(2, "alpha", false),
                member(3, "ア", false),
                member(4, "あ", false)));

    assertThat(ids(sorted)).containsExactly(1L, 2L, 3L, 4L);
  }

  @Test
  void AC_F14_1_表示名が同じなら_IDの順() {
    List<Member> sorted =
        MemberRules.sorted(
            List.of(member(9, "同じ", false), member(3, "同じ", false), member(5, "同じ", false)));

    assertThat(ids(sorted)).containsExactly(3L, 5L, 9L);
  }
}
