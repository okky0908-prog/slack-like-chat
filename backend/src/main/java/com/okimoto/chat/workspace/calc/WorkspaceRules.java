package com.okimoto.chat.workspace.calc;

import com.okimoto.chat.common.calc.FieldError;
import com.okimoto.chat.common.calc.TextRules;
import java.util.List;
import org.jspecify.annotations.Nullable;

/**
 * ワークスペースの名前の決まり（docs/features.md F-10）。1〜50文字。ほかと同じでもよい。前後の空白を除いてから調べ（1.4）、1行で出す文の決まり
 * （common.calc.TextRules）に従う
 */
public final class WorkspaceRules {

  static final int NAME_MAX = 50;

  private WorkspaceRules() {}

  /** 保存する名前。前後の空白（全角の空白を含む）を除く */
  public static String normalizeName(String name) {
    return name.strip();
  }

  /** 名前の違反。送られなかった（null）ときは、入っていないとみなす */
  public static List<FieldError> nameErrors(@Nullable String name) {
    String code =
        name == null ? "REQUIRED" : TextRules.requiredLineError(normalizeName(name), NAME_MAX);
    return code == null ? List.of() : List.of(new FieldError("name", code));
  }

  /** 削除の確認の名前の違反。送られない・空白だけなら、入っていないとみなす（ほかの違反は、名前が合わないとして扱う） */
  public static List<FieldError> deletionNameErrors(@Nullable String name) {
    return name == null || normalizeName(name).isEmpty()
        ? List.of(new FieldError("name", "REQUIRED"))
        : List.of();
  }

  /** 削除の確認の名前が、今の名前と合うか。前後の空白を除いて比べる（保存した名前にも空白はない） */
  public static boolean confirmsDeletion(String name, String current) {
    return normalizeName(name).equals(current);
  }
}
