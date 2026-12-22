package com.okimoto.chat.common.calc;

import org.jspecify.annotations.Nullable;

/**
 * 1行で出す文（表示名・ステータス・ワークスペースの名前など）の決まり。違反の理由の code を返し、なければ null
 *
 * <ul>
 *   <li>制御文字（改行・NUL など）、行・段落の区切り、文字の向きを変える制御、対になっていないサロゲートは使えない（周りの表示を崩したり、DB
 *       に保存できなかったりするため）。ゼロ幅接合子は、絵文字の組み立てに使うので通す
 *   <li>文字数は、絵文字も1文字と数える（コードポイントの数。DB の {@code varchar} の数え方と同じ）
 * </ul>
 */
public final class TextRules {

  private TextRules() {}

  /** 名前のように、入っていないといけない文。空白と見えない文字（ゼロ幅スペースなど）だけは、見えないので入っていないとみなす */
  public static @Nullable String requiredLineError(String text, int max) {
    return text.codePoints().allMatch(TextRules::invisible) ? "REQUIRED" : lineError(text, max);
  }

  /** 空でもよい文 */
  public static @Nullable String lineError(String text, int max) {
    if (text.codePointCount(0, text.length()) > max) {
      return "TOO_LONG";
    }
    return text.codePoints().allMatch(TextRules::usable) ? null : "INVALID_FORMAT";
  }

  /** 空白（ノーブレークスペースを含む）と、見えない書式の文字 */
  private static boolean invisible(int codePoint) {
    return Character.isWhitespace(codePoint)
        || Character.isSpaceChar(codePoint)
        || Character.getType(codePoint) == Character.FORMAT;
  }

  private static boolean usable(int codePoint) {
    return switch (Character.getType(codePoint)) {
      case Character.CONTROL,
          Character.SURROGATE,
          Character.LINE_SEPARATOR,
          Character.PARAGRAPH_SEPARATOR ->
          false;
      default -> !bidiControl(codePoint);
    };
  }

  /** 文字の向きを変える制御（U+202A〜U+202E の埋め込み・上書き、U+2066〜U+2069 の分離） */
  private static boolean bidiControl(int codePoint) {
    return (codePoint >= 0x202A && codePoint <= 0x202E)
        || (codePoint >= 0x2066 && codePoint <= 0x2069);
  }
}
