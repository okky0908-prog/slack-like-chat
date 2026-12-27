package com.okimoto.chat.workspace.service;

import com.okimoto.chat.common.service.ApiException;
import com.okimoto.chat.realtime.service.Announcer;
import com.okimoto.chat.workspace.calc.Invite;
import com.okimoto.chat.workspace.calc.InvitePreview;
import com.okimoto.chat.workspace.calc.InviteRules;
import com.okimoto.chat.workspace.calc.Membership;
import com.okimoto.chat.workspace.calc.WorkspaceSummary;
import com.okimoto.chat.workspace.repository.InviteRepository;
import com.okimoto.chat.workspace.repository.InviteRepository.Acceptance;
import java.security.SecureRandom;
import java.time.Clock;
import java.util.Base64;
import java.util.List;
import java.util.Optional;
import org.jspecify.annotations.Nullable;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

/**
 * 招待リンクの発行と承諾（docs/api.md 2.2、docs/features.md F-11・F-12）
 *
 * <p>使えないリンクは、期限切れ・無効・でたらめのどれも同じ 404 にし、どのワークスペースのものだったかを教えない（AC-F12-4）
 */
@Service
public class InviteService {

  /** トークンの長さ（256ビット）。総当たりで当てられないので、回数の制限は付けない（docs/api.md 2.2） */
  private static final int TOKEN_BYTES = 32;

  private final InviteRepository invites;
  private final Clock clock;
  private final Announcer announcer;
  private final SecureRandom random = new SecureRandom();

  public InviteService(InviteRepository invites, Clock clock, Announcer announcer) {
    this.invites = invites;
    this.clock = clock;
    this.announcer = announcer;
  }

  /**
   * 今使えるリンク（オーナーだけ）
   *
   * @return なければ空（期限の切れたものも）
   * @throws ApiException メンバーでない（404）。オーナーでない（403）
   */
  public Optional<Invite> current(long workspaceId, long userId) {
    requireOwner(invites.membership(workspaceId, userId));
    return invites.current(workspaceId, clock.instant());
  }

  /**
   * 発行し直す（オーナーだけ）。前のリンクは使えなくなる
   *
   * @throws ApiException メンバーでない（404）。オーナーでない（403）
   */
  public Invite reissue(long workspaceId, long userId) {
    byte[] bytes = new byte[TOKEN_BYTES];
    random.nextBytes(bytes);
    Invite invite =
        new Invite(
            Base64.getUrlEncoder().withoutPadding().encodeToString(bytes),
            InviteRules.expiresAt(clock.instant()));
    requireOwner(invites.replace(workspaceId, userId, invite));
    return invite;
  }

  /**
   * 無効にする（オーナーだけ）
   *
   * @throws ApiException メンバーでない（404）。オーナーでない（403）
   */
  public void revoke(long workspaceId, long userId) {
    requireOwner(invites.revoke(workspaceId, userId));
  }

  /**
   * リンクを開いた人に見せるもの
   *
   * @param viewerId ログインしている人。していなければ null
   * @throws ApiException 使えないリンク（404）
   */
  public InvitePreview preview(String token, @Nullable Long viewerId) {
    return invites.preview(token, clock.instant(), viewerId).orElseThrow(InviteService::notFound);
  }

  /**
   * 参加する。参加済みなら、何もせずに同じものを返す
   *
   * @throws ApiException 使えないリンク（404）。参加する人が退会した（401）
   */
  public WorkspaceSummary accept(String token, long userId) {
    return switch (invites.accept(token, userId, clock.instant())) {
      case Acceptance.Joined joined -> {
        WorkspaceSummary workspace = joined.workspace();
        announcer.conversationAdded(workspace.id(), workspace.generalChannelId(), List.of(userId));
        announcer.membersChanged(workspace.id());
        yield workspace;
      }
      case Acceptance.InvalidInvite invalid -> throw notFound();
      case Acceptance.Withdrawn withdrawn ->
          throw new ApiException(HttpStatus.UNAUTHORIZED, "UNAUTHENTICATED");
    };
  }

  private static void requireOwner(Membership membership) {
    switch (membership) {
      case NONE -> throw notFound();
      case MEMBER -> throw new ApiException(HttpStatus.FORBIDDEN, "FORBIDDEN");
      case OWNER -> {}
    }
  }

  private static ApiException notFound() {
    return new ApiException(HttpStatus.NOT_FOUND, "NOT_FOUND");
  }
}
