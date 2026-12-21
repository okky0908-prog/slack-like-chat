package com.okimoto.chat.profile.calc;

import com.okimoto.chat.common.calc.FieldError;
import java.util.Arrays;
import java.util.List;
import org.jspecify.annotations.Nullable;

/**
 * アバターの決まり（docs/features.md F-03）：JPEG・PNG・WebP、5MB まで。
 *
 * <p>形式は、名前や送られた Content-Type
 * ではなく、中身の先頭の目印で見分ける（AC-F03-4）。目印のあとが画像として正しいかまでは確かめない（ブラウザが読めなければ、表示名の1文字目を出す）
 */
public final class AvatarRules {

  /** 5MB（5 × 1024 × 1024 バイト）。ちょうどは受け付ける */
  public static final long MAX_BYTES = 5L * 1024 * 1024;

  private static final byte[] JPEG = {(byte) 0xFF, (byte) 0xD8, (byte) 0xFF};
  private static final byte[] PNG = {(byte) 0x89, 'P', 'N', 'G', 0x0D, 0x0A, 0x1A, 0x0A};
  private static final byte[] RIFF = {'R', 'I', 'F', 'F'};
  private static final byte[] WEBP = {'W', 'E', 'B', 'P'};

  private AvatarRules() {}

  /** 中身の先頭で形式を見分ける。使えない形式なら null */
  public static @Nullable ImageType detect(byte[] content) {
    if (startsWith(content, 0, JPEG)) {
      return ImageType.JPEG;
    }
    if (startsWith(content, 0, PNG)) {
      return ImageType.PNG;
    }
    // RIFF の入れ物で、8バイト目からが WEBP（4〜7バイト目は大きさ）
    if (startsWith(content, 0, RIFF) && startsWith(content, 8, WEBP)) {
      return ImageType.WEBP;
    }
    return null;
  }

  /** 違反があれば、項目 {@code file} の理由を1つ返す */
  public static List<FieldError> check(byte @Nullable [] content) {
    if (content == null || content.length == 0) {
      return List.of(new FieldError("file", "REQUIRED"));
    }
    if (content.length > MAX_BYTES) {
      return List.of(new FieldError("file", "TOO_LARGE"));
    }
    return detect(content) == null
        ? List.of(new FieldError("file", "UNSUPPORTED_TYPE"))
        : List.of();
  }

  private static boolean startsWith(byte[] content, int offset, byte[] marker) {
    if (content.length < offset + marker.length) {
      return false;
    }
    return Arrays.equals(content, offset, offset + marker.length, marker, 0, marker.length);
  }
}
