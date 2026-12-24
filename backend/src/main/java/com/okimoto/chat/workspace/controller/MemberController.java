package com.okimoto.chat.workspace.controller;

import com.okimoto.chat.profile.calc.Profile;
import com.okimoto.chat.profile.controller.MeResponse;
import com.okimoto.chat.workspace.calc.Member;
import com.okimoto.chat.workspace.service.MemberService;
import java.util.List;
import org.jspecify.annotations.Nullable;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/** メンバー一覧とキック（docs/api.md 2.2） */
@RestController
public class MemberController {

  private final MemberService members;

  public MemberController(MemberService members) {
    this.members = members;
  }

  /** メンバーの全員 */
  @GetMapping("/api/workspaces/{workspaceId}/members")
  List<MemberResponse> list(@PathVariable long workspaceId, Authentication authentication) {
    return members.list(workspaceId, userId(authentication)).stream()
        .map(MemberResponse::of)
        .toList();
  }

  /** 退出する（{@code /members/{userId}} より先に当たる） */
  @DeleteMapping("/api/workspaces/{workspaceId}/members/me")
  @ResponseStatus(HttpStatus.NO_CONTENT)
  void leave(@PathVariable long workspaceId, Authentication authentication) {
    members.leave(workspaceId, userId(authentication));
  }

  /** キックする */
  @DeleteMapping("/api/workspaces/{workspaceId}/members/{userId}")
  @ResponseStatus(HttpStatus.NO_CONTENT)
  void kick(
      @PathVariable long workspaceId, @PathVariable long userId, Authentication authentication) {
    members.kick(workspaceId, userId(authentication), userId);
  }

  private static long userId(Authentication authentication) {
    return Long.parseLong(authentication.getName());
  }

  /**
   * メンバー一覧の1人
   *
   * @param avatarUrl 自分の情報（{@link MeResponse}）と同じ形。なければ null
   * @param role {@code owner} か {@code member}
   */
  public record MemberResponse(
      long id,
      String username,
      String displayName,
      String statusText,
      @Nullable String avatarUrl,
      String role) {

    public static MemberResponse of(Member member) {
      Profile profile = member.profile();
      return new MemberResponse(
          profile.id(),
          profile.username(),
          profile.displayName(),
          profile.statusText(),
          MeResponse.avatarUrl(profile),
          member.owner() ? "owner" : "member");
    }
  }
}
