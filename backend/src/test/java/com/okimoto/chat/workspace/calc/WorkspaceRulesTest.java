package com.okimoto.chat.workspace.calc;

import static org.assertj.core.api.Assertions.assertThat;

import com.okimoto.chat.common.calc.FieldError;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

/** ワークスペースの名前の決まり（docs/features.md F-10、1.4） */
class WorkspaceRulesTest {

  @Test
  void AC_F10_2_前後の空白を除いてから調べる() {
    assertThat(WorkspaceRules.normalizeName("  開発　")).isEqualTo("開発");
    assertThat(WorkspaceRules.nameErrors(" " + "a".repeat(50) + " ")).isEmpty();
  }

  @ParameterizedTest
  @CsvSource({"a, ''", "50, ''", "51, TOO_LONG"})
  void AC_F10_2_文字数の境界(String length, String code) {
    String name = length.equals("a") ? "a" : "😀".repeat(Integer.parseInt(length));

    assertThat(WorkspaceRules.nameErrors(name))
        .isEqualTo(code.isEmpty() ? List.of() : List.of(new FieldError("name", code)));
  }

  @Test
  void AC_F10_2_送られない_空_空白と見えない文字だけは_入っていないとみなす() {
    for (String name : new String[] {null, "", " 　", "​"}) {
      assertThat(WorkspaceRules.nameErrors(name))
          .containsExactly(new FieldError("name", "REQUIRED"));
    }
  }

  @Test
  void AC_F10_2_改行や文字の向きを変える制御は使えない() {
    for (String name : new String[] {"a\nb", "a‮b"}) {
      assertThat(WorkspaceRules.nameErrors(name))
          .containsExactly(new FieldError("name", "INVALID_FORMAT"));
    }
  }

  @Test
  void AC_F16_2_削除の確認の名前は_送られない_空白だけなら入っていないとみなす() {
    for (String name : new String[] {null, "", " 　"}) {
      assertThat(WorkspaceRules.deletionNameErrors(name))
          .containsExactly(new FieldError("name", "REQUIRED"));
    }
    assertThat(WorkspaceRules.deletionNameErrors("開発")).isEmpty();
  }

  @Test
  void AC_F16_2_削除の確認の名前は_前後の空白を除いて今の名前と同じときだけ合う() {
    assertThat(WorkspaceRules.confirmsDeletion(" 開発　", "開発")).isTrue();
    assertThat(WorkspaceRules.confirmsDeletion("開発する", "開発")).isFalse();
    assertThat(WorkspaceRules.confirmsDeletion("開", "開発")).isFalse();
    assertThat(WorkspaceRules.confirmsDeletion("Dev", "dev")).isFalse();
  }
}
