package com.okimoto.chat.auth.calc;

import com.okimoto.chat.common.calc.FieldError;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.regex.Pattern;
import org.jspecify.annotations.Nullable;

/**
 * 登録の入力の決まり（docs/features.md F-01）。項目ごとに、違反の理由を1つ返す
 *
 * <ul>
 *   <li>ユーザーID：4〜20文字の半角英数字と {@code _}。大文字も受け付け、小文字にして保存する（{@link #normalize}）
 *   <li>パスワード：8〜72文字、かつ72バイト以下（BCrypt は72バイトより後ろを無視するため）
 * </ul>
 */
public final class SignupRules {

  static final int USERNAME_MIN = 4;
  static final int USERNAME_MAX = 20;
  static final int PASSWORD_MIN = 8;
  static final int PASSWORD_MAX = 72;
  static final int PASSWORD_MAX_BYTES = 72;

  private static final Pattern USERNAME_CHARS = Pattern.compile("[A-Za-z0-9_]+");

  private SignupRules() {}

  public static List<FieldError> check(@Nullable String username, @Nullable String password) {
    List<FieldError> errors = new ArrayList<>();
    String usernameCode = usernameError(username);
    if (usernameCode != null) {
      errors.add(new FieldError("username", usernameCode));
    }
    String passwordCode = passwordError(password);
    if (passwordCode != null) {
      errors.add(new FieldError("password", passwordCode));
    }
    return errors;
  }

  /** 保存するときの形（小文字）。ログインのときも、この形にしてから探す */
  public static String normalize(String username) {
    return username.toLowerCase(Locale.ROOT);
  }

  private static @Nullable String usernameError(@Nullable String username) {
    if (username == null || username.isEmpty()) {
      return "REQUIRED";
    }
    int length = username.codePointCount(0, username.length());
    if (length < USERNAME_MIN) {
      return "TOO_SHORT";
    }
    if (length > USERNAME_MAX) {
      return "TOO_LONG";
    }
    return USERNAME_CHARS.matcher(username).matches() ? null : "INVALID_FORMAT";
  }

  /** パスワードの違反の理由。なければ null。パスワードの変更の新しいパスワードにも使う（docs/features.md F-04） */
  public static @Nullable String passwordError(@Nullable String password) {
    if (password == null || password.isEmpty()) {
      return "REQUIRED";
    }
    int length = password.codePointCount(0, password.length());
    if (length < PASSWORD_MIN) {
      return "TOO_SHORT";
    }
    if (length > PASSWORD_MAX) {
      return "TOO_LONG";
    }
    return password.getBytes(StandardCharsets.UTF_8).length > PASSWORD_MAX_BYTES
        ? "TOO_MANY_BYTES"
        : null;
  }
}
