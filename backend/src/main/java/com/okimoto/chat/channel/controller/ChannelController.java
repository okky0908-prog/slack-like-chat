package com.okimoto.chat.channel.controller;

import com.okimoto.chat.channel.calc.ChannelListing;
import com.okimoto.chat.channel.calc.SidebarChannel;
import com.okimoto.chat.channel.service.ChannelService;
import java.util.List;
import org.jspecify.annotations.Nullable;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/** チャンネルの作成・一覧・参加・退出とサイドバー（docs/api.md 2.2・2.3・3.2） */
@RestController
public class ChannelController {

  private final ChannelService channels;

  public ChannelController(ChannelService channels) {
    this.channels = channels;
  }

  /** パブリックの全部と、参加しているプライベート */
  @GetMapping("/api/workspaces/{workspaceId}/channels")
  List<ChannelListing> list(@PathVariable long workspaceId, Authentication authentication) {
    return channels.list(workspaceId, userId(authentication));
  }

  /** 作る */
  @PostMapping("/api/workspaces/{workspaceId}/channels")
  @ResponseStatus(HttpStatus.CREATED)
  ChannelListing create(
      @PathVariable long workspaceId, @RequestBody NewChannel body, Authentication authentication) {
    return channels.create(
        workspaceId, userId(authentication), body.name(), body.description(), body.isPrivate());
  }

  /** サイドバー。DM と未読の数は、それぞれを作る段階で足す */
  @GetMapping("/api/workspaces/{workspaceId}/sidebar")
  Sidebar sidebar(@PathVariable long workspaceId, Authentication authentication) {
    return new Sidebar(channels.sidebar(workspaceId, userId(authentication)));
  }

  /** パブリックに参加する */
  @PostMapping("/api/channels/{conversationId}/join")
  @ResponseStatus(HttpStatus.NO_CONTENT)
  void join(@PathVariable long conversationId, Authentication authentication) {
    channels.join(conversationId, userId(authentication));
  }

  /** 退出する */
  @DeleteMapping("/api/channels/{conversationId}/members/me")
  @ResponseStatus(HttpStatus.NO_CONTENT)
  void leave(@PathVariable long conversationId, Authentication authentication) {
    channels.leave(conversationId, userId(authentication));
  }

  private static long userId(Authentication authentication) {
    return Long.parseLong(authentication.getName());
  }

  /** 作るときに送るもの。{@code isPrivate} を送らなければパブリック */
  record NewChannel(
      @Nullable String name, @Nullable String description, @Nullable Boolean isPrivate) {}

  record Sidebar(List<SidebarChannel> channels) {}
}
