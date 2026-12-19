package com.okimoto.chat.profile.calc;

import static org.assertj.core.api.Assertions.assertThat;

import com.okimoto.chat.common.calc.FieldError;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.List;
import java.util.stream.Stream;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;

/** アバターの決まり（docs/features.md F-03）。形式は中身の先頭で見分ける */
class AvatarRulesTest {

  static final byte[] JPEG = bytes(0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10);
  static final byte[] PNG = bytes(0x89, 'P', 'N', 'G', 0x0D, 0x0A, 0x1A, 0x0A, 0x00);
  static final byte[] WEBP = ascii("RIFF\0\0\0\0WEBPVP8 ");

  static byte[] bytes(int... values) {
    byte[] result = new byte[values.length];
    for (int i = 0; i < values.length; i++) {
      result[i] = (byte) values[i];
    }
    return result;
  }

  static byte[] ascii(String text) {
    return text.getBytes(StandardCharsets.ISO_8859_1);
  }

  /** 先頭が {@code head} で、全体が {@code size} バイトの中身 */
  static byte[] sized(byte[] head, long size) {
    return Arrays.copyOf(head, Math.toIntExact(size));
  }

  static Stream<Arguments> contents() {
    return Stream.of(
        Arguments.of("JPEG", JPEG, ImageType.JPEG),
        Arguments.of("PNG", PNG, ImageType.PNG),
        Arguments.of("WebP", WEBP, ImageType.WEBP),
        // 使えない形式（AC-F03-4：名前を画像にしただけのファイル）
        Arguments.of("GIF", ascii("GIF89a"), null),
        Arguments.of("文字", ascii("hello, world"), null),
        Arguments.of("RIFF でも WebP でない（WAVE）", ascii("RIFF\0\0\0\0WAVEfmt "), null),
        // 先頭の目印の途中で終わる
        Arguments.of("JPEG の途中", bytes(0xFF, 0xD8), null),
        Arguments.of("PNG の途中", bytes(0x89, 'P', 'N', 'G'), null),
        Arguments.of("RIFF の途中", ascii("RIFF\0\0\0\0WEB"), null),
        Arguments.of("空", new byte[0], null));
  }

  @ParameterizedTest(name = "{0} → {2}")
  @MethodSource("contents")
  void AC_F03_4_形式は中身の先頭で見分ける(String label, byte[] content, ImageType expected) {
    assertThat(AvatarRules.detect(content)).isEqualTo(expected);
  }

  @Test
  void AC_F03_2_5MBちょうどは受け付ける() {
    assertThat(AvatarRules.check(sized(PNG, AvatarRules.MAX_BYTES))).isEmpty();
  }

  @Test
  void AC_F03_2_5MBを1バイト超えると_TOO_LARGE() {
    assertThat(AvatarRules.check(sized(PNG, AvatarRules.MAX_BYTES + 1)))
        .isEqualTo(List.of(new FieldError("file", "TOO_LARGE")));
  }

  @Test
  void AC_F03_4_使えない形式は_UNSUPPORTED_TYPE() {
    assertThat(AvatarRules.check(ascii("not an image")))
        .isEqualTo(List.of(new FieldError("file", "UNSUPPORTED_TYPE")));
  }

  @Test
  void ファイルがない_空なら_REQUIRED() {
    assertThat(AvatarRules.check(null)).isEqualTo(List.of(new FieldError("file", "REQUIRED")));
    assertThat(AvatarRules.check(new byte[0]))
        .isEqualTo(List.of(new FieldError("file", "REQUIRED")));
  }
}
