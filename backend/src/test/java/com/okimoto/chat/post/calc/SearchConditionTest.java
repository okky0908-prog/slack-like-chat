package com.okimoto.chat.post.calc;

import static org.assertj.core.api.Assertions.assertThat;

import com.okimoto.chat.common.calc.FieldError;
import java.time.Instant;
import java.util.List;
import org.jspecify.annotations.Nullable;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

/** 検索の条件（docs/features.md F-38・F-43） */
class SearchConditionTest {

  private static SearchCondition dates(@Nullable Instant after, @Nullable Instant before) {
    return new SearchCondition(null, null, null, after, before);
  }

  @ParameterizedTest
  @CsvSource({
    "0001-01-01T00:00:00Z, true",
    "0000-12-31T23:59:59Z, false",
    "9999-12-31T23:59:59Z, true",
    "+10000-01-01T00:00:00Z, false"
  })
  void 日時は_DBに入る範囲の端まで使える(Instant time, boolean usable) {
    assertThat(dates(time, null).errors())
        .isEqualTo(usable ? List.of() : List.of(new FieldError("after", "INVALID_FORMAT")));
    assertThat(dates(null, time).errors())
        .isEqualTo(usable ? List.of() : List.of(new FieldError("before", "INVALID_FORMAT")));
  }

  @Test
  void AC_F43_1_絞り込みが1つあれば_言葉はなくてもよい() {
    Instant time = Instant.EPOCH;
    assertThat(new SearchCondition(null, null, null, null, null).errors())
        .containsExactly(new FieldError("q", "REQUIRED"));
    assertThat(new SearchCondition(" ", 1L, null, null, null).errors()).isEmpty();
    assertThat(new SearchCondition(null, null, 1L, null, null).errors()).isEmpty();
    assertThat(dates(time, null).errors()).isEmpty();
    assertThat(dates(null, time).errors()).isEmpty();
    // 絞り込みがあっても、長すぎる言葉は断る
    assertThat(new SearchCondition("a".repeat(101), 1L, null, null, null).errors())
        .containsExactly(new FieldError("q", "TOO_LONG"));
  }

  @Test
  void 語は_全角も含む空白で区切り_空の語は入れない() {
    assertThat(new SearchCondition(" 見積　API\n案 ", null, null, null, null).words())
        .containsExactly("見積", "API", "案");
    assertThat(dates(Instant.EPOCH, null).words()).isEmpty();
  }
}
