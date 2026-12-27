package com.okimoto.chat.post.calc;

import static org.assertj.core.api.Assertions.assertThat;

import com.okimoto.chat.common.calc.FieldError;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;

/** 投稿の本文の決まり（docs/features.md F-30、docs/test-plan.md 5.1） */
class PostRulesTest {

  private static List<FieldError> body(String code) {
    return List.of(new FieldError("body", code));
  }

  @ParameterizedTest
  @CsvSource({"1, ''", "4000, ''", "4001, TOO_LONG"})
  void AC_F30_2_本文の文字数の境界は_絵文字も1文字と数える(int length, String code) {
    assertThat(PostRules.bodyErrors("😀".repeat(length), false))
        .isEqualTo(code.isEmpty() ? List.of() : body(code));
  }

  @Test
  void AC_F30_2_本文が送られない_空_空白と改行と見えない文字だけは_入っていないとみなす() {
    for (String value : new String[] {null, "", " 　", "\n\t\n", "\u200B\u00A0"}) {
      assertThat(PostRules.bodyErrors(value, false)).isEqualTo(body("REQUIRED"));
    }
  }

  @Test
  void AC_F35_1_添付があれば空でもよいが_長すぎる本文は使えない() {
    for (String value : new String[] {null, "", " \n"}) {
      assertThat(PostRules.bodyErrors(value, true)).isEmpty();
    }
    assertThat(PostRules.bodyErrors("a".repeat(4001), true)).isEqualTo(body("TOO_LONG"));
  }

  @ParameterizedTest
  @ValueSource(strings = {"1行目\n2行目", "\tfoo();", "  前後の空白  ", "👨\u200D👩\u200D👧", "a\u000Bb"})
  void 改行やタブを含む本文は使える(String value) {
    assertThat(PostRules.bodyErrors(value, false)).isEmpty();
  }

  @Test
  void DBに保存できない文字_NULと対になっていないサロゲート_は使えない() {
    for (String value : new String[] {"a\0b", "a\uD83D", "\uDE00a"}) {
      assertThat(PostRules.bodyErrors(value, false)).isEqualTo(body("INVALID_FORMAT"));
    }
  }
}
