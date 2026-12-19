package com.okimoto.chat.auth.service;

import com.okimoto.chat.auth.calc.SignupRules;
import com.okimoto.chat.auth.redis.LoginAttempts;
import com.okimoto.chat.auth.redis.LoginAttempts.Attempt;
import com.okimoto.chat.auth.repository.UserRepository;
import com.okimoto.chat.auth.repository.UserRepository.Credentials;
import com.okimoto.chat.auth.repository.UserRepository.Me;
import com.okimoto.chat.common.calc.FieldError;
import com.okimoto.chat.common.service.ApiException;
import java.util.List;
import java.util.Optional;
import org.jspecify.annotations.Nullable;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.dao.DataAccessException;
import org.springframework.http.HttpStatus;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;

/** 登録とログインの確かめ（docs/features.md F-01・F-02）。ログインの状態を作るのは Controller */
@Service
public class AuthService {

  private static final Logger log = LoggerFactory.getLogger(AuthService.class);

  private final UserRepository users;
  private final PasswordEncoder passwords;
  private final LoginAttempts attempts;

  /** 登録のない人・退会した人のときに比べる、使われないハッシュ。比べずにすぐ断ると、応答の速さの違いで「その ID は登録がない」と分かってしまうため（AC-F02-2） */
  private final String unusedHash;

  public AuthService(UserRepository users, PasswordEncoder passwords, LoginAttempts attempts) {
    this.users = users;
    this.passwords = passwords;
    this.attempts = attempts;
    this.unusedHash = passwords.encode("unused password for timing");
  }

  /**
   * 登録する
   *
   * @return 登録した人の ID
   * @throws ApiException 入力が決まりの外（400）、ユーザーID が使われている（409 {@code USERNAME_TAKEN}）
   */
  public long signup(@Nullable String username, @Nullable String password) {
    List<FieldError> errors = SignupRules.check(username, password);
    if (!errors.isEmpty()) {
      throw ApiException.validation(errors);
    }
    return users
        .insert(SignupRules.normalize(username), passwords.encode(password))
        .orElseThrow(() -> new ApiException(HttpStatus.CONFLICT, "USERNAME_TAKEN"));
  }

  /**
   * ユーザーID（大文字・小文字は問わない）とパスワードを確かめる。失敗の回数を、確かめる前に数える（docs/redis.md 4章）
   *
   * <p>入力の形は、登録の決まり（{@link SignupRules}）で見る。決まりを厳しくすると、すでに登録した人が決まりの外になってログインできなくなるので、
   * 決まりを変えるときは、ログインの側をどうするかも決める
   *
   * @return ログインする人の ID
   * @throws ApiException どちらかが違う。どちらが違うかは教えない（401 {@code BAD_CREDENTIALS}）。止めている（429 {@code
   *     LOGIN_LOCKED}）。失敗の回数を数えられない（503 {@code UNAVAILABLE}）
   */
  public long login(@Nullable String username, @Nullable String password) {
    List<FieldError> errors = SignupRules.check(username, password);
    // 形が決まりの外のユーザーID は、どの人とも一致しない。数えずに断る（むだなキーを増やさないため）
    if (username == null || errors.stream().anyMatch(e -> e.field().equals("username"))) {
      throw badCredentials();
    }
    String normalized = SignupRules.normalize(username);
    Attempt attempt = begin(normalized);
    // 決まりの外のパスワードも、どの人とも一致しない。DB（NUL 文字を受け付けない）や BCrypt（72バイトまで）に渡さない
    boolean possible = errors.isEmpty();
    Optional<Credentials> found = possible ? users.findCredentials(normalized) : Optional.empty();
    String hash = found.map(Credentials::passwordHash).orElse(null);
    boolean matches = passwords.matches(possible ? password : "", hash == null ? unusedHash : hash);
    if (hash == null || !matches) {
      recordFailure(normalized, attempt);
      throw badCredentials();
    }
    try {
      attempts.succeeded(normalized);
    } catch (DataAccessException e) {
      // パスワードは正しいので、本人を断らない。失敗の記録が残るだけ（次の試しで数えられる）
      log.warn("ログインの失敗の記録を消せなかった", e);
    }
    return found.get().id();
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

  private void recordFailure(String username, Attempt attempt) {
    try {
      attempts.failed(username, attempt);
    } catch (DataAccessException e) {
      // 止める印を付けられなくても、失敗の記録が残っているので、次の試しは断れる
      log.warn("ログインを止める印を付けられなかった", e);
    }
  }

  private static ApiException badCredentials() {
    return new ApiException(HttpStatus.UNAUTHORIZED, "BAD_CREDENTIALS");
  }

  /** 自分の情報。ログインの状態が残っていても、退会していれば空 */
  public Optional<Me> me(long userId) {
    return users.findMe(userId);
  }
}
