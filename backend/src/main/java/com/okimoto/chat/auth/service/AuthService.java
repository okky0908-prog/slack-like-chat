package com.okimoto.chat.auth.service;

import com.okimoto.chat.auth.calc.SignupRules;
import com.okimoto.chat.auth.repository.UserRepository;
import com.okimoto.chat.auth.repository.UserRepository.Credentials;
import com.okimoto.chat.auth.repository.UserRepository.Me;
import com.okimoto.chat.common.calc.FieldError;
import com.okimoto.chat.common.service.ApiException;
import java.util.List;
import java.util.Optional;
import org.jspecify.annotations.Nullable;
import org.springframework.http.HttpStatus;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;

/** 登録とログインの確かめ（docs/features.md F-01・F-02）。ログインの状態を作るのは Controller */
@Service
public class AuthService {

  private final UserRepository users;
  private final PasswordEncoder passwords;

  /** 登録のない人・退会した人のときに比べる、使われないハッシュ。比べずにすぐ断ると、応答の速さの違いで「その ID は登録がない」と分かってしまうため（AC-F02-2） */
  private final String unusedHash;

  public AuthService(UserRepository users, PasswordEncoder passwords) {
    this.users = users;
    this.passwords = passwords;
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
   * ユーザーID（大文字・小文字は問わない）とパスワードを確かめる
   *
   * @return ログインする人の ID
   * @throws ApiException どちらかが違う。どちらが違うかは教えない（401 {@code BAD_CREDENTIALS}）
   */
  public long login(@Nullable String username, @Nullable String password) {
    // 登録の決まりに合わない値は、どの人とも一致しない。DB（NUL 文字を受け付けない）や BCrypt（72バイトまで）に渡さない
    boolean possible = SignupRules.check(username, password).isEmpty();
    String given = possible ? password : "";
    Optional<Credentials> found =
        possible ? users.findCredentials(SignupRules.normalize(username)) : Optional.empty();
    String hash = found.map(Credentials::passwordHash).orElse(null);
    boolean matches = passwords.matches(given, hash == null ? unusedHash : hash);
    if (hash == null || !matches) {
      throw new ApiException(HttpStatus.UNAUTHORIZED, "BAD_CREDENTIALS");
    }
    return found.get().id();
  }

  /** 自分の情報。ログインの状態が残っていても、退会していれば空 */
  public Optional<Me> me(long userId) {
    return users.findMe(userId);
  }
}
