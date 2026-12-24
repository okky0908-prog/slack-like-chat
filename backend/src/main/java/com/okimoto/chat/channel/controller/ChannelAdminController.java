package com.okimoto.chat.channel.controller;

import com.okimoto.chat.channel.calc.ChannelListing;
import com.okimoto.chat.channel.service.ChannelAdminService;
import com.okimoto.chat.workspace.controller.MemberController.MemberResponse;
import java.util.List;
import org.jspecify.annotations.Nullable;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/** チャンネルの編集・削除・公開の切替・招待・参加者の管理（docs/api.md 2.3） */
@RestController
public class ChannelAdminController {

  private final ChannelAdminService channels;

  public ChannelAdminController(ChannelAdminService channels) {
    this.channels = channels;
  }

  /** 名前・説明を変える。送った項目だけを変える */
  @PatchMapping("/api/channels/{conversationId}")
  ChannelListing edit(
      @PathVariable long conversationId,
      @RequestBody ChannelChanges body,
      Authentication authentication) {
    return channels.edit(conversationId, userId(authentication), body.name(), body.description());
  }

  /** 削除する */
  @DeleteMapping("/api/channels/{conversationId}")
  @ResponseStatus(HttpStatus.NO_CONTENT)
  void delete(@PathVariable long conversationId, Authentication authentication) {
    channels.delete(conversationId, userId(authentication));
  }

  /** 公開・非公開を切り替える */
  @PutMapping("/api/channels/{conversationId}/visibility")
  @ResponseStatus(HttpStatus.NO_CONTENT)
  void changeVisibility(
      @PathVariable long conversationId,
      @RequestBody Visibility body,
      Authentication authentication) {
    channels.changeVisibility(conversationId, userId(authentication), body.isPrivate());
  }

  /** 参加者の全員 */
  @GetMapping("/api/channels/{conversationId}/members")
  List<MemberResponse> participants(
      @PathVariable long conversationId, Authentication authentication) {
    return channels.participants(conversationId, userId(authentication)).stream()
        .map(MemberResponse::of)
        .toList();
  }

  /** プライベートに招待する */
  @PostMapping("/api/channels/{conversationId}/members")
  @ResponseStatus(HttpStatus.NO_CONTENT)
  void invite(
      @PathVariable long conversationId,
      @RequestBody Invitation body,
      Authentication authentication) {
    channels.invite(conversationId, userId(authentication), body.userIds());
  }

  /** 参加者を外す（{@code /members/me} の退出は ChannelController） */
  @DeleteMapping("/api/channels/{conversationId}/members/{userId}")
  @ResponseStatus(HttpStatus.NO_CONTENT)
  void remove(
      @PathVariable long conversationId, @PathVariable long userId, Authentication authentication) {
    channels.remove(conversationId, userId(authentication), userId);
  }

  private static long userId(Authentication authentication) {
    return Long.parseLong(authentication.getName());
  }

  record ChannelChanges(@Nullable String name, @Nullable String description) {}

  record Visibility(@Nullable Boolean isPrivate) {}

  record Invitation(@Nullable List<Long> userIds) {}
}
