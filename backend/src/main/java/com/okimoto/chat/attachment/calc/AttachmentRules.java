package com.okimoto.chat.attachment.calc;

import com.okimoto.chat.common.calc.FieldError;
import com.okimoto.chat.common.calc.TextRules;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Objects;
import org.jspecify.annotations.Nullable;

/** 添付の決まり（docs/features.md F-35） */
public final class AttachmentRules {

  public static final int PER_POST = 4;

  static final int FILE_NAME_MAX = 255;

  /** これより大きい幅・高さは、本物とみなさない */
  static final int SIDE_MAX = 100_000;

  private AttachmentRules() {}

  /** 送る前の申告の違反 */
  public static List<FieldError> check(
      @Nullable String fileName, @Nullable String contentType, @Nullable Long byteSize) {
    List<FieldError> errors = new ArrayList<>();
    String name =
        fileName == null ? "REQUIRED" : TextRules.requiredTextError(fileName, FILE_NAME_MAX);
    if (name != null) {
      errors.add(new FieldError("fileName", name));
    }
    AttachmentType type = AttachmentType.of(contentType);
    if (type == null) {
      errors.add(new FieldError("contentType", "UNSUPPORTED_TYPE"));
    }
    if (byteSize == null || byteSize < 1) {
      errors.add(new FieldError("byteSize", "REQUIRED"));
    } else if (type != null && byteSize > type.maxBytes()) {
      errors.add(new FieldError("byteSize", "TOO_LARGE"));
    }
    return errors;
  }

  /** 幅と高さは、場所を取るためだけに使う。片方だけ・範囲の外なら、分からないものとして扱う */
  public static boolean isUsableSize(@Nullable Integer width, @Nullable Integer height) {
    return width != null
        && height != null
        && width >= 1
        && height >= 1
        && width <= SIDE_MAX
        && height <= SIDE_MAX;
  }

  /** 送られた実物の違反。なければ null */
  public static @Nullable String contentError(
      AttachmentType declared, long declaredSize, byte[] head, long size) {
    if (size != declaredSize) {
      return "SIZE_MISMATCH";
    }
    return AttachmentType.detect(head) == declared ? null : "UNSUPPORTED_TYPE";
  }

  /** 投稿に付ける ID の並びの違反 */
  public static List<FieldError> idErrors(List<@Nullable Long> ids) {
    if (ids.size() > PER_POST) {
      return List.of(new FieldError("attachmentIds", "TOO_MANY"));
    }
    return ids.stream().anyMatch(Objects::isNull) || new HashSet<>(ids).size() < ids.size()
        ? List.of(new FieldError("attachmentIds", "INVALID"))
        : List.of();
  }
}
