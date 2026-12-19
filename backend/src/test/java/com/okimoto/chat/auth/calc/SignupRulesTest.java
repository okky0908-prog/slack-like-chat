package com.okimoto.chat.auth.calc;

import static org.assertj.core.api.Assertions.assertThat;

import com.okimoto.chat.common.calc.FieldError;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

/** 登録の入力の決まり（docs/features.md F-01）。境界の内側と外側を、表と同じ並びで確かめる */
class SignupRulesTest {

  private static final String OK_PASSWORD = "password";
  private static final String OK_USERNAME = "alice";

  @ParameterizedTest(name = "ユーザーID「{0}」→ {1}")
  @CsvSource(
      nullValues = "NULL",
      value = {
        // 境界の内側：4・20文字、使える文字（英字の大文字も、小文字にして受け付ける）
        "abcd, ",
        "abcdefghijklmnopqrst, ",
        "Ab_9, ",
        // 境界の外側：3・21文字
        "abc, TOO_SHORT",
        "abcdefghijklmnopqrstu, TOO_LONG",
        // 使えない文字（全角・記号・空白）
        "ａｂｃｄ, INVALID_FORMAT",
        "ab-cd, INVALID_FORMAT",
        "'ab cd', INVALID_FORMAT",
        // 入っていない
        "'', REQUIRED",
        "NULL, REQUIRED",
      })
  void AC_F01_2_ユーザーIDは4から20文字の半角英数字と下線(String username, String code) {
    var errors = SignupRules.check(username, OK_PASSWORD);

    assertThat(errors)
        .isEqualTo(code == null ? List.of() : List.of(new FieldError("username", code)));
  }

  @ParameterizedTest(name = "パスワード：{0} → {1}")
  @CsvSource(
      nullValues = "NULL",
      value = {
        // 境界の内側：8・72文字、72バイト（全角は1文字3バイト）
        "a*8, ",
        "a*72, ",
        "あ*24, ",
        // 境界の外側：7・73文字、73バイト
        "a*7, TOO_SHORT",
        "a*73, TOO_LONG",
        "あ*24+a, TOO_MANY_BYTES",
        // 入っていない
        "'', REQUIRED",
        "NULL, REQUIRED",
      })
  void AC_F01_2_パスワードは8から72文字かつ72バイト以下(String pattern, String code) {
    var errors = SignupRules.check(OK_USERNAME, expand(pattern));

    assertThat(errors)
        .isEqualTo(code == null ? List.of() : List.of(new FieldError("password", code)));
  }

  @Test
  void AC_F01_2_両方が違えば_項目ごとに理由を返す() {
    assertThat(SignupRules.check("abc", "a"))
        .containsExactly(
            new FieldError("username", "TOO_SHORT"), new FieldError("password", "TOO_SHORT"));
  }

  @Test
  void ユーザーIDは小文字にして保存する() {
    assertThat(SignupRules.normalize("Alice_01")).isEqualTo("alice_01");
  }

  /** 「あ*24+a」のように、文字と回数で書いた値を広げる（null と空文字はそのまま） */
  private static String expand(String pattern) {
    if (pattern == null || pattern.isEmpty()) {
      return pattern;
    }
    StringBuilder text = new StringBuilder();
    for (String part : pattern.split("\\+")) {
      String[] repeat = part.split("\\*");
      text.append(repeat[0].repeat(repeat.length == 2 ? Integer.parseInt(repeat[1]) : 1));
    }
    return text.toString();
  }
}
