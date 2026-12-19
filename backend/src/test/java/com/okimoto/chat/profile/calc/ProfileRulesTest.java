package com.okimoto.chat.profile.calc;

import static org.assertj.core.api.Assertions.assertThat;

import com.okimoto.chat.common.calc.FieldError;
import java.util.List;
import java.util.stream.Stream;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;

/** プロフィールの入力の決まり（docs/features.md F-03）。境界の内側と外側を確かめる */
class ProfileRulesTest {

  /** 文字数は、絵文字も1文字と数える（サロゲートペアで2つの char になる） */
  private static final String EMOJI = "😀";

  static Stream<Arguments> displayNames() {
    return Stream.of(
        // 境界の内側：1・30文字
        Arguments.of("1文字", "a", null),
        Arguments.of("30文字", "a".repeat(30), null),
        Arguments.of("絵文字30文字", EMOJI.repeat(30), null),
        Arguments.of("空白を含む", "山田 太郎", null),
        // ゼロ幅接合子は、家族などの絵文字の組み立てに使うので通す
        Arguments.of("組み立てた絵文字", "👨\u200D👩\u200D👧", null),
        // 境界の外側：0・31文字
        Arguments.of("空", "", "REQUIRED"),
        Arguments.of("31文字", "a".repeat(31), "TOO_LONG"),
        Arguments.of("絵文字31文字", EMOJI.repeat(31), "TOO_LONG"),
        // 空白だけは、名前が見えないので入っていないとみなす
        Arguments.of("半角の空白だけ", "   ", "REQUIRED"),
        Arguments.of("全角の空白だけ", "　", "REQUIRED"),
        Arguments.of("ノーブレークスペースだけ", "\u00A0", "REQUIRED"),
        // 見えない文字（ゼロ幅スペースなど）だけも、名前が見えない
        Arguments.of("ゼロ幅スペースだけ", "\u200B\u200B", "REQUIRED"),
        Arguments.of("空白とゼロ幅接合子だけ", " \u200D ", "REQUIRED"),
        // 制御文字（改行・NUL）と、対になっていないサロゲート（DB に保存できない）
        Arguments.of("改行", "a\nb", "INVALID_FORMAT"),
        Arguments.of("NUL", "a\u0000b", "INVALID_FORMAT"),
        Arguments.of("対のないサロゲート", "a\uD800b", "INVALID_FORMAT"),
        // 行・段落の区切りと、文字の向きを変える制御（周りの表示を崩す）
        Arguments.of("行の区切り", "a\u2028b", "INVALID_FORMAT"),
        Arguments.of("段落の区切り", "a\u2029b", "INVALID_FORMAT"),
        Arguments.of("右から左への上書き", "a\u202Eb", "INVALID_FORMAT"),
        Arguments.of("向きの分離", "a\u2066b\u2069", "INVALID_FORMAT"));
  }

  @ParameterizedTest(name = "表示名：{0} → {2}")
  @MethodSource("displayNames")
  void AC_F03_2_表示名は1から30文字(String label, String displayName, String code) {
    assertThat(ProfileRules.check(displayName, null))
        .isEqualTo(code == null ? List.of() : List.of(new FieldError("displayName", code)));
  }

  static Stream<Arguments> statusTexts() {
    return Stream.of(
        // 境界の内側：0・100文字
        Arguments.of("空", "", null),
        Arguments.of("100文字", "a".repeat(100), null),
        Arguments.of("絵文字100文字", EMOJI.repeat(100), null),
        Arguments.of("空白だけ", "  ", null),
        // 境界の外側：101文字
        Arguments.of("101文字", "a".repeat(101), "TOO_LONG"),
        Arguments.of("改行", "a\nb", "INVALID_FORMAT"),
        Arguments.of("NUL", "\u0000", "INVALID_FORMAT"),
        Arguments.of("対のないサロゲート", "\uDC00", "INVALID_FORMAT"),
        Arguments.of("行の区切り", "a\u2028b", "INVALID_FORMAT"),
        Arguments.of("左から右への埋め込み", "\u202Aa", "INVALID_FORMAT"));
  }

  @ParameterizedTest(name = "ステータス：{0} → {2}")
  @MethodSource("statusTexts")
  void AC_F03_2_ステータスは0から100文字(String label, String statusText, String code) {
    assertThat(ProfileRules.check(null, statusText))
        .isEqualTo(code == null ? List.of() : List.of(new FieldError("statusText", code)));
  }

  @Test
  void 送られなかった項目は確かめない() {
    assertThat(ProfileRules.check(null, null)).isEmpty();
  }

  @Test
  void AC_F03_2_両方が違えば_項目ごとに理由を返す() {
    assertThat(ProfileRules.check("", "a".repeat(101)))
        .containsExactly(
            new FieldError("displayName", "REQUIRED"), new FieldError("statusText", "TOO_LONG"));
  }
}
