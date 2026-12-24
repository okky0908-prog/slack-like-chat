package com.okimoto.chat.channel.calc;

import static org.assertj.core.api.Assertions.assertThat;

import com.okimoto.chat.common.calc.FieldError;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;

/** チャンネルの名前と説明の決まり（docs/features.md F-20、1.4） */
class ChannelRulesTest {

  private static List<FieldError> name(String code) {
    return List.of(new FieldError("name", code));
  }

  @Test
  void AC_F20_2_前後の空白を除き_英字は小文字にそろえる() {
    assertThat(ChannelRules.normalizeName("  Dev-Team_企画　")).isEqualTo("dev-team_企画");
    assertThat(ChannelRules.nameErrors(" " + "A".repeat(50) + " ")).isEmpty();
  }

  @Test
  void AC_F20_2_小文字にそろえるのは英字だけで_ほかの文字は変えない() {
    // ロケールの大文字・小文字の決まり（トルコ語の I など）や、全角の英字には触れない
    assertThat(ChannelRules.normalizeName("ＡＢİ")).isEqualTo("ＡＢİ");
  }

  @ParameterizedTest
  @CsvSource({"1, ''", "50, ''", "51, TOO_LONG"})
  void AC_F20_2_名前の文字数の境界(int length, String code) {
    assertThat(ChannelRules.nameErrors("😀".repeat(length)))
        .isEqualTo(code.isEmpty() ? List.of() : name(code));
  }

  @Test
  void AC_F20_2_名前が送られない_空_空白と見えない文字だけは_入っていないとみなす() {
    for (String value : new String[] {null, "", " 　", "​"}) {
      assertThat(ChannelRules.nameErrors(value)).isEqualTo(name("REQUIRED"));
    }
  }

  @ParameterizedTest
  @ValueSource(strings = {"a b", "a　b", "a b", "a\tb", "#dev", "a@b", "a​b", "a\nb", "a‮b"})
  void AC_F20_2_名前に空白_シャープ_アットマーク_見えない文字_制御は使えない(String value) {
    assertThat(ChannelRules.nameErrors(value)).isEqualTo(name("INVALID_FORMAT"));
  }

  @Test
  void AC_F20_2_日本語と記号と絵文字の組み立ては使える() {
    // ゼロ幅接合子（U+200D）は、絵文字の組み立てに使うので通す
    assertThat(ChannelRules.nameErrors("企画-2027_かな.カナ👨‍👩")).isEmpty();
  }

  @ParameterizedTest
  @CsvSource({"0, ''", "250, ''", "251, TOO_LONG"})
  void AC_F20_2_説明の文字数の境界(int length, String code) {
    assertThat(ChannelRules.descriptionErrors("あ".repeat(length)))
        .isEqualTo(code.isEmpty() ? List.of() : List.of(new FieldError("description", code)));
  }

  @Test
  void AC_F20_2_説明は送られなければ空で_前後の空白を除き_空白は使えるが改行は使えない() {
    assertThat(ChannelRules.descriptionErrors(null)).isEmpty();
    assertThat(ChannelRules.normalizeDescription(null)).isEmpty();
    assertThat(ChannelRules.normalizeDescription("  企画 の 相談　")).isEqualTo("企画 の 相談");
    assertThat(ChannelRules.descriptionErrors(" " + "あ".repeat(250) + " ")).isEmpty();
    assertThat(ChannelRules.descriptionErrors("a\nb"))
        .containsExactly(new FieldError("description", "INVALID_FORMAT"));
  }

  record Row(long id, String name, boolean general) {}

  @Test
  void generalを先頭に_あとは名前の辞書の順で_同じならIDの順に並べる() {
    List<Row> rows =
        List.of(
            new Row(5, "ばんごう", false),
            new Row(4, "あさ", false),
            new Row(1, "general", true),
            new Row(3, "zeta", false),
            new Row(6, "アサ", false),
            new Row(2, "alpha", false));

    List<Row> sorted = ChannelRules.sorted(rows, Row::name, Row::general, Row::id);

    // 英字はかなより前。ひらがなとカタカナは区別しない（同じなら ID の順）
    assertThat(sorted.stream().map(Row::id)).containsExactly(1L, 2L, 3L, 4L, 6L, 5L);
  }
}
