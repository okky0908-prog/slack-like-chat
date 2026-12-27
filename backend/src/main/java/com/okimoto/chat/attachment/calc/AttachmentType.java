package com.okimoto.chat.attachment.calc;

import com.okimoto.chat.profile.calc.AvatarRules;
import com.okimoto.chat.profile.calc.ImageType;
import java.nio.charset.StandardCharsets;
import java.util.Set;
import org.jspecify.annotations.Nullable;

/** 添付に使える形式（docs/features.md F-35） */
public enum AttachmentType {
  JPEG("image", "image/jpeg"),
  PNG("image", "image/png"),
  GIF("image", "image/gif"),
  WEBP("image", "image/webp"),
  MP4("video", "video/mp4"),
  WEBM("video", "video/webm");

  /** 形式を見分けるのに読む、先頭の大きさ */
  public static final int HEAD_BYTES = 512;

  private static final long MB = 1024 * 1024;

  /**
   * MP4 の種類の名前（5〜8バイト目が {@code ftyp} のファイルの、9〜12バイト目）。同じ入れ物を使う HEIC・AVIF（画像）や QuickTime
   * は、開けないブラウザがあるので含めない
   */
  private static final Set<String> MP4_BRANDS =
      Set.of(
          "isom", "iso2", "iso3", "iso4", "iso5", "iso6", "iso7", "iso8", "iso9", "mp41", "mp42",
          "avc1", "M4V ", "MSNV", "dash");

  private final String kind;
  private final String contentType;

  AttachmentType(String kind, String contentType) {
    this.kind = kind;
    this.contentType = contentType;
  }

  public String kind() {
    return kind;
  }

  public String contentType() {
    return contentType;
  }

  public long maxBytes() {
    return kind.equals("image") ? 10 * MB : 100 * MB;
  }

  public static @Nullable AttachmentType of(@Nullable String contentType) {
    for (AttachmentType type : values()) {
      if (type.contentType.equals(contentType)) {
        return type;
      }
    }
    return null;
  }

  /** 中身の先頭で見分ける（N-44）。使えない形式なら null */
  public static @Nullable AttachmentType detect(byte[] head) {
    ImageType image = AvatarRules.detect(head);
    if (image != null) {
      return of(image.contentType());
    }
    // 1バイトを1文字として見る
    String text = new String(head, StandardCharsets.ISO_8859_1);
    if (text.startsWith("GIF87a") || text.startsWith("GIF89a")) {
      return GIF;
    }
    if (text.startsWith("ftyp", 4) && text.length() >= 12) {
      return MP4_BRANDS.contains(text.substring(8, 12)) ? MP4 : null;
    }
    // Matroska の入れ物で、種類（DocType：0x42 0x82、長さ 0x84）が webm
    boolean isWebm =
        text.startsWith("\u001A\u0045\u00DF\u00A3") && text.contains("\u0042\u0082\u0084webm");
    return isWebm ? WEBM : null;
  }
}
