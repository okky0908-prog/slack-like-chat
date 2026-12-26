package com.okimoto.chat.post.calc;

import com.okimoto.chat.common.calc.FieldError;
import com.okimoto.chat.common.calc.TextRules;
import java.util.List;
import org.jspecify.annotations.Nullable;

/** 投稿の決まり（docs/features.md F-30） */
public final class PostRules {

  static final int BODY_MAX = 4000;

  private PostRules() {}

  /** 本文の違反。送られなかった（null）ときは、入っていないとみなす。前後の空白は、除かずに数える（書かれたまま保存するため） */
  public static List<FieldError> bodyErrors(@Nullable String body) {
    String code = body == null ? "REQUIRED" : TextRules.requiredTextError(body, BODY_MAX);
    return code == null ? List.of() : List.of(new FieldError("body", code));
  }
}
