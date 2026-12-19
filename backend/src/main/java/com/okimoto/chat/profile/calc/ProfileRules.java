package com.okimoto.chat.profile.calc;

import com.okimoto.chat.common.calc.FieldError;
import java.util.ArrayList;
import java.util.List;
import org.jspecify.annotations.Nullable;

/**
 * プロフィールの入力の決まり（docs/features.md F-03）。項目ごとに、違反の理由を1つ返す
 *
 * <ul>
 *   <li>表示名：1〜30文字。空白だけは、名前が見えないので入っていないとみなす
 *   <li>ステータス：0〜100文字
 *   <li>どちらも、制御文字（改行・NUL など）と、対になっていないサロゲートは使えない（1行で出す文で、DB に保存できない文字もあるため）
 * </ul>
 *
 * <p>文字数は、絵文字も1文字と数える（コードポイントの数。DB の {@code varchar} の数え方と同じ）
 */
public final class ProfileRules {

  static final int DISPLAY_NAME_MAX = 30;
  static final int STATUS_TEXT_MAX = 100;

  private ProfileRules() {}

  /** 送られなかった項目（null）は変えないので、確かめない */
  public static List<FieldError> check(@Nullable String displayName, @Nullable String statusText) {
    List<FieldError> errors = new ArrayList<>();
    String displayNameCode = displayName == null ? null : displayNameError(displayName);
    if (displayNameCode != null) {
      errors.add(new FieldError("displayName", displayNameCode));
    }
    String statusTextCode = statusText == null ? null : textError(statusText, STATUS_TEXT_MAX);
    if (statusTextCode != null) {
      errors.add(new FieldError("statusText", statusTextCode));
    }
    return errors;
  }

  private static @Nullable String displayNameError(String displayName) {
    return displayName.isBlank() ? "REQUIRED" : textError(displayName, DISPLAY_NAME_MAX);
  }

  private static @Nullable String textError(String text, int max) {
    if (text.codePointCount(0, text.length()) > max) {
      return "TOO_LONG";
    }
    return text.codePoints().allMatch(ProfileRules::usable) ? null : "INVALID_FORMAT";
  }

  private static boolean usable(int codePoint) {
    int type = Character.getType(codePoint);
    return type != Character.CONTROL && type != Character.SURROGATE;
  }
}
