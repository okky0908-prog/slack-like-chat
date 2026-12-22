package com.okimoto.chat.auth.service;

import com.okimoto.chat.auth.redis.LoginAttempts;
import com.okimoto.chat.auth.redis.LoginAttempts.Attempt;
import com.okimoto.chat.common.service.ApiException;
import org.jspecify.annotations.Nullable;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.dao.DataAccessException;
import org.springframework.http.HttpStatus;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;

/**
 * パスワードを、失敗の回数を数えてから確かめる（docs/redis.md 4章）。ログイン（F-02）と、パスワードの変更・退会の今のパスワードの確認（F-04）が、同じキーと同じ手順で使う
 * （AC-F05-5）
 */
@Service
public class PasswordGate {

  private static final Logger log = LoggerFactory.getLogger(PasswordGate.class);

  private final PasswordEncoder passwords;
  private final LoginAttempts attempts;

  /** ハッシュがない（登録のない人・退会した人）ときに比べる、使われないハッシュ。比べずにすぐ断ると、応答の速さの違いで「その ID は登録がない」と分かってしまうため（AC-F02-2） */
  private final String unusedHash;

  public PasswordGate(PasswordEncoder passwords, LoginAttempts attempts) {
    this.passwords = passwords;
    this.attempts = attempts;
    this.unusedHash = passwords.encode("unused password for timing");
  }

  /**
   * 数えてから確かめる。正しければ失敗の記録を消し、違えば失敗に数える
   *
   * @param username 小文字にしたユーザーID（数えるキー）
   * @param password 確かめるパスワード。決まりの外のもの（DB や BCrypt に渡せないもの）は、呼ぶ側で空にしておく
   * @param hash 正しいパスワードのハッシュ。登録のない人・退会した人は null（どのパスワードとも一致しない）
   * @return 正しいか
   * @throws ApiException 止めている（429 {@code LOGIN_LOCKED}）。失敗の回数を数えられない（503 {@code UNAVAILABLE}）
   */
  public boolean verify(String username, String password, @Nullable String hash) {
    Attempt attempt = begin(username);
    boolean matches = passwords.matches(password, hash == null ? unusedHash : hash) && hash != null;
    if (matches) {
      succeeded(username);
    } else {
      recordFailure(username, attempt);
    }
    return matches;
  }

  public String encode(String password) {
    return passwords.encode(password);
  }

  private Attempt begin(String username) {
    Attempt attempt;
    try {
      attempt = attempts.begin(username);
    } catch (DataAccessException e) {
      // 数えられないまま通すと、総当たりを防げなくなる（docs/non-functional.md 5.1）
      throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "UNAVAILABLE");
    }
    if (!attempt.allowed()) {
      throw ApiException.retryAfter(
          HttpStatus.TOO_MANY_REQUESTS, "LOGIN_LOCKED", attempt.retryAfter());
    }
    return attempt;
  }

  private void succeeded(String username) {
    try {
      attempts.succeeded(username);
    } catch (DataAccessException e) {
      // パスワードは正しいので、本人を断らない。失敗の記録が残るだけ（次の試しで数えられる）
      log.warn("ログインの失敗の記録を消せなかった", e);
    }
  }

  private void recordFailure(String username, Attempt attempt) {
    try {
      attempts.failed(username, attempt);
    } catch (DataAccessException e) {
      // 止める印を付けられなくても、失敗の記録が残っているので、次の試しは断れる
      log.warn("ログインを止める印を付けられなかった", e);
    }
  }
}
