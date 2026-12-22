package com.okimoto.chat.auth.service;

import com.okimoto.chat.auth.calc.SignupRules;
import com.okimoto.chat.auth.repository.UserRepository;
import com.okimoto.chat.auth.repository.UserRepository.Credentials;
import com.okimoto.chat.common.calc.FieldError;
import com.okimoto.chat.common.service.ApiException;
import java.util.List;
import java.util.Optional;
import org.jspecify.annotations.Nullable;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

/** 登録とログインの確かめ（docs/features.md F-01・F-02）。ログインの状態を作るのは Controller */
@Service
public class AuthService {

  private final UserRepository users;
  private final PasswordGate gate;

  public AuthService(UserRepository users, PasswordGate gate) {
    this.users = users;
    this.gate = gate;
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
        .insert(SignupRules.normalize(username), gate.encode(password))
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
    // 決まりの外のパスワードも、どの人とも一致しない。DB（NUL 文字を受け付けない）や BCrypt（72バイトまで）に渡さない
    boolean possible = errors.isEmpty();
    Optional<Credentials> found = possible ? users.findCredentials(normalized) : Optional.empty();
    String hash = found.map(Credentials::passwordHash).orElse(null);
    if (!gate.verify(normalized, possible ? password : "", hash)) {
      throw badCredentials();
    }
    return found.get().id();
  }

  private static ApiException badCredentials() {
    return new ApiException(HttpStatus.UNAUTHORIZED, "BAD_CREDENTIALS");
  }
}
