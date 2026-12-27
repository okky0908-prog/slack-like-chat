package com.okimoto.chat.attachment.calc;

import static org.assertj.core.api.Assertions.assertThat;

import com.okimoto.chat.common.calc.FieldError;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

/** 添付の決まり（docs/features.md F-35、docs/test-plan.md 5.1） */
class AttachmentRulesTest {

  private static final long MB = 1024 * 1024;

  private static byte[] bytes(String latin1) {
    return latin1.getBytes(StandardCharsets.ISO_8859_1);
  }

  private static List<String> codes(List<FieldError> errors) {
    return errors.stream().map(e -> e.field() + ":" + e.code()).toList();
  }

  @ParameterizedTest
  @CsvSource({
    "image/jpeg, 10485760, ''",
    "image/png, 10485761, TOO_LARGE",
    "image/gif, 1, ''",
    "image/webp, 0, REQUIRED",
    "video/mp4, 104857600, ''",
    "video/webm, 104857601, TOO_LARGE",
  })
  void AC_F35_2_大きさの上限ちょうどは使え_1バイト超えると使えない(String type, long size, String code) {
    assertThat(codes(AttachmentRules.check("a", type, size)))
        .isEqualTo(code.isEmpty() ? List.of() : List.of("byteSize:" + code));
  }

  @Test
  void AC_F35_2_ほかの形式と_名前や大きさのないものは使えない() {
    assertThat(codes(AttachmentRules.check("a.svg", "image/svg+xml", 200 * MB)))
        .containsExactly("contentType:UNSUPPORTED_TYPE");
    assertThat(codes(AttachmentRules.check(null, null, null)))
        .containsExactly("fileName:REQUIRED", "contentType:UNSUPPORTED_TYPE", "byteSize:REQUIRED");
    assertThat(AttachmentRules.check("あ".repeat(255), "image/png", 1L)).isEmpty();
    assertThat(codes(AttachmentRules.check("あ".repeat(256), "image/png", 1L)))
        .containsExactly("fileName:TOO_LONG");
  }

  @Test
  void AC_F35_3_中身の先頭で形式を見分ける() {
    assertThat(AttachmentType.detect(bytes("\u00FF\u00D8\u00FF"))).isEqualTo(AttachmentType.JPEG);
    assertThat(AttachmentType.detect(bytes("\u0089PNG\r\n\u001A\n"))).isEqualTo(AttachmentType.PNG);
    assertThat(AttachmentType.detect(bytes("RIFF1234WEBP"))).isEqualTo(AttachmentType.WEBP);
    assertThat(AttachmentType.detect(bytes("GIF87a"))).isEqualTo(AttachmentType.GIF);
    assertThat(AttachmentType.detect(bytes("GIF89a"))).isEqualTo(AttachmentType.GIF);
    assertThat(AttachmentType.detect(bytes("\0\0\0\u0020ftypisom"))).isEqualTo(AttachmentType.MP4);
    String ebml = "\u001A\u0045\u00DF\u00A3\u009F";
    assertThat(AttachmentType.detect(bytes(ebml + "\u0042\u0082\u0084webm")))
        .isEqualTo(AttachmentType.WEBM);

    // 同じ入れ物の、使えない形式（HEIC・QuickTime・Matroska）と、途中で切れたもの
    for (String head :
        new String[] {
          "\0\0\0\u0020ftypheic",
          "\0\0\0\u0020ftypqt  ",
          "\0\0\0\u0020ftyp",
          ebml + "\u0042\u0082\u0088matroska",
          "xxxx\u0042\u0082\u0084webm",
          "GIF90a",
          "<svg>",
          ""
        }) {
      assertThat(AttachmentType.detect(bytes(head))).as(head).isNull();
    }
  }

  @Test
  void AC_F35_3_申告と違う大きさと形式を断る() {
    byte[] gif = bytes("GIF89a");
    assertThat(AttachmentRules.contentError(AttachmentType.GIF, 6, gif, 6)).isNull();
    assertThat(AttachmentRules.contentError(AttachmentType.GIF, 7, gif, 6))
        .isEqualTo("SIZE_MISMATCH");
    assertThat(AttachmentRules.contentError(AttachmentType.PNG, 6, gif, 6))
        .isEqualTo("UNSUPPORTED_TYPE");
  }

  @Test
  void AC_F35_2_付けられるのは_違うものを4件まで() {
    assertThat(AttachmentRules.idErrors(List.of(1L, 2L, 3L, 4L))).isEmpty();
    assertThat(codes(AttachmentRules.idErrors(List.of(1L, 2L, 3L, 4L, 5L))))
        .containsExactly("attachmentIds:TOO_MANY");
    assertThat(codes(AttachmentRules.idErrors(List.of(1L, 1L))))
        .containsExactly("attachmentIds:INVALID");
    assertThat(codes(AttachmentRules.idErrors(Arrays.asList(1L, null))))
        .containsExactly("attachmentIds:INVALID");
  }

  @ParameterizedTest
  @CsvSource({
    "1, 1, true",
    "100000, 100000, true",
    ", 1, false",
    "1, , false",
    "0, 1, false",
    "1, 0, false",
    "100001, 1, false",
    "1, 100001, false"
  })
  void 幅と高さは_両方が範囲の内にあるときだけ使う(Integer width, Integer height, boolean usable) {
    assertThat(AttachmentRules.isUsableSize(width, height)).isEqualTo(usable);
  }
}
