package com.okimoto.chat.auth.service;

import com.okimoto.chat.auth.calc.SignupRules;
import com.okimoto.chat.auth.redis.UserSessions;
import com.okimoto.chat.auth.repository.UserRepository;
import com.okimoto.chat.auth.repository.UserRepository.Account;
import com.okimoto.chat.channel.calc.VanishingChannel;
import com.okimoto.chat.channel.repository.ChannelRepository;
import com.okimoto.chat.common.calc.FieldError;
import com.okimoto.chat.common.service.ApiException;
import com.okimoto.chat.profile.calc.UserSummary;
import com.okimoto.chat.profile.service.ProfileService;
import com.okimoto.chat.realtime.service.Announcer;
import com.okimoto.chat.workspace.calc.OwnedWorkspace;
import com.okimoto.chat.workspace.repository.WorkspaceRepository;
import java.util.ArrayList;
import java.util.List;
import org.jspecify.annotations.Nullable;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.dao.DataAccessException;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

/**
 * パスワードの変更と退会（docs/features.md F-04）。どちらも今のパスワードを、ログインと同じく失敗の回数を数えてから確かめる（AC-F05-5）。
 *
 * <p>オーナーのワークスペースがあると、退会できない（AC-F04-4）。先に譲渡するか、削除してもらう
 */
@Service
public class AccountService {

  private static final Logger log = LoggerFactory.getLogger(AccountService.class);

  private final UserRepository users;
  private final PasswordGate gate;
  private final UserSessions sessions;
  private final ProfileService profiles;
  private final WorkspaceRepository workspaces;
  private final ChannelRepository channels;
  private final Announcer announcer;

  public AccountService(
      UserRepository users,
      PasswordGate gate,
      UserSessions sessions,
      ProfileService profiles,
      WorkspaceRepository workspaces,
      ChannelRepository channels,
      Announcer announcer) {
    this.users = users;
    this.gate = gate;
    this.sessions = sessions;
    this.profiles = profiles;
    this.workspaces = workspaces;
    this.channels = channels;
    this.announcer = announcer;
  }

  /** 退会の前の確認。オーナーのワークスペースがあれば、退会できない（AC-F04-4）。自分だけのプライベートチャンネルは、退会で消える（AC-F22-4） */
  public WithdrawalCheck withdrawalCheck(long userId) {
    return new WithdrawalCheck(workspaces.ownedBy(userId), channels.vanishingFor(userId));
  }

  /** 退会の前の確認（docs/api.md 2.1 の GET /api/me/withdrawal） */
  public record WithdrawalCheck(
      List<OwnedWorkspace> ownedWorkspaces, List<VanishingChannel> vanishingChannels) {}

  /**
   * パスワードを変え、変えたブラウザのほかのログインをすべて消す（AC-F04-2）
   *
   * <p>DB を先に変える。ログインを先に消すと、消してから変えるまでの間に古いパスワードでログインした人が残るため。 ログインを消せなければ 503 {@code
   * OTHER_SESSIONS_REMAIN} を返す（パスワードは変わっている。ほかのブラウザが使えるまま「変えた」と伝えないため）
   *
   * @param sessionId 変えたブラウザのログイン。これだけ残す
   * @throws ApiException 入力が決まりの外（400）。今のパスワードが違う（400 {@code WRONG_PASSWORD}）。止めている（429 {@code
   *     LOGIN_LOCKED}）。失敗の回数を数えられない（503 {@code UNAVAILABLE}）。変えたが、ほかのログインを消せない（503 {@code
   *     OTHER_SESSIONS_REMAIN}）。退会した（401）
   */
  public void changePassword(
      long userId,
      @Nullable String currentPassword,
      @Nullable String newPassword,
      String sessionId) {
    List<FieldError> errors =
        new ArrayList<>(currentPasswordErrors("currentPassword", currentPassword));
    String newCode = SignupRules.passwordError(newPassword);
    if (newCode != null) {
      errors.add(new FieldError("newPassword", newCode));
    }
    if (!errors.isEmpty()) {
      // 今のパスワードを確かめる前なので、失敗に数えない
      throw ApiException.validation(errors);
    }
    confirm(userId, currentPassword);
    if (!users.updatePassword(userId, gate.encode(newPassword))) {
      throw unauthenticated();
    }
    try {
      sessions.deleteAllExcept(userId, sessionId);
    } catch (DataAccessException e) {
      log.error("パスワードを変えたが、ほかのログインを消せなかった", e);
      // 変える前の 503（UNAVAILABLE）と分ける。画面は「変わった」と伝え、古いパスワードでの再送（失敗に数える）を防ぐ
      throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "OTHER_SESSIONS_REMAIN");
    }
  }

  /**
   * 退会する。プロフィールのキャッシュを退会した人として上書きし、すべてのログインを消す（AC-F04-5）
   *
   * <p>ログインやキャッシュを直せなくても、退会は DB で確定しているので成功にする。残ったログインでは、自分の情報が 401 になり使えない （自分の情報は、退会したかを DB で見る）
   *
   * @throws ApiException 入力が決まりの外（400）。パスワードが違う（400 {@code WRONG_PASSWORD}）。止めている（429 {@code
   *     LOGIN_LOCKED}）。オーナーのワークスペースがある（409 {@code OWNER_MUST_TRANSFER}）。失敗の回数を数えられない（503 {@code
   *     UNAVAILABLE}）。すでに退会した（401）
   */
  public void withdraw(long userId, @Nullable String password) {
    List<FieldError> errors = currentPasswordErrors("password", password);
    if (!errors.isEmpty()) {
      throw ApiException.validation(errors);
    }
    confirm(userId, password);
    List<Long> joined = announcer.before().workspaces(userId);
    // 本人の画面は、ログインが消えたことで閉じられる
    List<Long> peers =
        announcer.before().peers(userId).stream().filter(id -> id != userId).toList();
    switch (users.withdraw(userId)) {
      case NOT_FOUND -> throw unauthenticated();
      case OWNER_OF_WORKSPACE ->
          // 先に譲渡するか、削除してもらう。どのワークスペースかは、退会の前の確認で返す
          throw new ApiException(HttpStatus.CONFLICT, "OWNER_MUST_TRANSFER");
      case WITHDRAWN -> {}
    }
    // ログインを先に消す（使えなくすることが先。キャッシュは表示のためのもの）
    try {
      sessions.deleteAll(userId);
    } catch (DataAccessException e) {
      log.error("退会したが、ログインを消せなかった", e);
    }
    try {
      profiles.refresh(userId);
    } catch (DataAccessException e) {
      // 退会は確定している。ほかの人の画面の名前は、キャッシュの期限（10分）まで退会前のまま出る
      log.warn("退会したが、プロフィールのキャッシュを直せなかった", e);
    }
    announcer.userChanged(userId, UserSummary.DELETED, peers);
    joined.forEach(announcer::membersChanged);
  }

  /** 今のパスワードが入っていないのは、入れ忘れ。確かめずに断る（失敗に数えない） */
  private static List<FieldError> currentPasswordErrors(String field, @Nullable String password) {
    return password == null || password.isEmpty()
        ? List.of(new FieldError(field, "REQUIRED"))
        : List.of();
  }

  /** 今のパスワードを、失敗の回数を数えてから確かめる */
  private void confirm(long userId, String password) {
    Account account = users.findAccount(userId).orElseThrow(AccountService::unauthenticated);
    // 決まりの外のパスワード（73バイト以上・NUL 文字）は、どれとも一致しない。BCrypt に渡さずに、失敗として数える
    String candidate = SignupRules.passwordError(password) == null ? password : "";
    if (!gate.verify(account.username(), candidate, account.passwordHash())) {
      throw new ApiException(HttpStatus.BAD_REQUEST, "WRONG_PASSWORD");
    }
  }

  private static ApiException unauthenticated() {
    return new ApiException(HttpStatus.UNAUTHORIZED, "UNAUTHENTICATED");
  }
}
