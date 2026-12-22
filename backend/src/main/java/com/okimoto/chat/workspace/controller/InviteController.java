package com.okimoto.chat.workspace.controller;

import com.okimoto.chat.workspace.calc.Invite;
import com.okimoto.chat.workspace.calc.InvitePreview;
import com.okimoto.chat.workspace.calc.WorkspaceSummary;
import com.okimoto.chat.workspace.service.InviteService;
import org.jspecify.annotations.Nullable;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.authentication.AnonymousAuthenticationToken;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/** 招待リンクの発行と承諾（docs/api.md 2.2） */
@RestController
public class InviteController {

  private final InviteService invites;

  public InviteController(InviteService invites) {
    this.invites = invites;
  }

  /** 今使えるリンク。なければ 204 */
  @GetMapping("/api/workspaces/{workspaceId}/invite")
  ResponseEntity<Invite> current(@PathVariable long workspaceId, Authentication authentication) {
    return invites
        .current(workspaceId, userId(authentication))
        .map(ResponseEntity::ok)
        .orElseGet(() -> ResponseEntity.noContent().build());
  }

  /** 発行し直す */
  @PostMapping("/api/workspaces/{workspaceId}/invite")
  Invite reissue(@PathVariable long workspaceId, Authentication authentication) {
    return invites.reissue(workspaceId, userId(authentication));
  }

  /** 無効にする */
  @DeleteMapping("/api/workspaces/{workspaceId}/invite")
  @ResponseStatus(HttpStatus.NO_CONTENT)
  void revoke(@PathVariable long workspaceId, Authentication authentication) {
    invites.revoke(workspaceId, userId(authentication));
  }

  /** リンクを開いた人に見せるもの（ログインしていなくても開ける） */
  @GetMapping("/api/invites/{token}")
  InvitePreview preview(@PathVariable String token, @Nullable Authentication authentication) {
    boolean signedIn =
        authentication != null && !(authentication instanceof AnonymousAuthenticationToken);
    return invites.preview(token, signedIn ? userId(authentication) : null);
  }

  /** 参加する */
  @PostMapping("/api/invites/{token}/acceptance")
  WorkspaceSummary accept(@PathVariable String token, Authentication authentication) {
    return invites.accept(token, userId(authentication));
  }

  private static long userId(Authentication authentication) {
    return Long.parseLong(authentication.getName());
  }
}
