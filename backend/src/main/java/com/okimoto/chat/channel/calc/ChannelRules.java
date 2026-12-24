package com.okimoto.chat.channel.calc;

import com.okimoto.chat.common.calc.FieldError;
import com.okimoto.chat.common.calc.TextRules;
import java.text.Collator;
import java.util.Comparator;
import java.util.List;
import java.util.Locale;
import java.util.function.Function;
import java.util.function.Predicate;
import java.util.function.ToLongFunction;
import org.jspecify.annotations.Nullable;

/**
 * チャンネルの名前と説明の決まり（docs/features.md F-20）。前後の空白を除いてから調べ（1.4）、1行で出す文の決まり（common.calc.TextRules）にも従う
 *
 * <ul>
 *   <li>名前：1〜50文字。空白・{@code #}・{@code @}・見えない書式の文字（ゼロ幅スペースなど。ゼロ幅接合子は除く）は使えない。英字（A〜Z）は小文字にそろえる
 *   <li>説明：0〜250文字
 * </ul>
 */
public final class ChannelRules {

  static final int NAME_MAX = 50;
  static final int DESCRIPTION_MAX = 250;
  private static final int ZERO_WIDTH_JOINER = 0x200D;

  private ChannelRules() {}

  /** 保存する名前。前後の空白を除き、英字（A〜Z）だけを小文字にする（ロケールの決まりや全角の英字には触れない） */
  public static String normalizeName(String name) {
    StringBuilder normalized = new StringBuilder();
    name.strip()
        .codePoints()
        .map(c -> c >= 'A' && c <= 'Z' ? c + ('a' - 'A') : c)
        .forEach(normalized::appendCodePoint);
    return normalized.toString();
  }

  /** 名前の違反。送られなかった（null）ときは、入っていないとみなす */
  public static List<FieldError> nameErrors(@Nullable String name) {
    String code = name == null ? "REQUIRED" : nameError(normalizeName(name));
    return code == null ? List.of() : List.of(new FieldError("name", code));
  }

  private static @Nullable String nameError(String name) {
    String code = TextRules.requiredLineError(name, NAME_MAX);
    if (code != null) {
      return code;
    }
    return name.codePoints().anyMatch(ChannelRules::forbiddenInName) ? "INVALID_FORMAT" : null;
  }

  private static boolean forbiddenInName(int codePoint) {
    return codePoint == '#'
        || codePoint == '@'
        || Character.isWhitespace(codePoint)
        || Character.isSpaceChar(codePoint)
        || (Character.getType(codePoint) == Character.FORMAT && codePoint != ZERO_WIDTH_JOINER);
  }

  /** 保存する説明。送られなければ空。前後の空白を除く */
  public static String normalizeDescription(@Nullable String description) {
    return description == null ? "" : description.strip();
  }

  /** 説明の違反。空でもよい */
  public static List<FieldError> descriptionErrors(@Nullable String description) {
    String code = TextRules.lineError(normalizeDescription(description), DESCRIPTION_MAX);
    return code == null ? List.of() : List.of(new FieldError("description", code));
  }

  /**
   * {@code #general}
   * を先頭に、あとは名前の順に並べる。名前は日本語の辞書の順（英字はかなより前。ひらがなとカタカナは区別せず、濁点は区別する。メンバー一覧と同じ）で比べ、同じなら ID の順にする
   */
  public static <T> List<T> sorted(
      List<T> rows, Function<T, String> name, Predicate<T> general, ToLongFunction<T> id) {
    Collator collator = Collator.getInstance(Locale.JAPANESE);
    collator.setStrength(Collator.SECONDARY);
    Comparator<T> order =
        Comparator.comparing((T row) -> !general.test(row))
            .thenComparing(name, collator)
            .thenComparingLong(id);
    return rows.stream().sorted(order).toList();
  }
}
