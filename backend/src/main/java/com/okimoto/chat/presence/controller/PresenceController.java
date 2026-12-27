package com.okimoto.chat.presence.controller;

import com.okimoto.chat.presence.service.PresenceService;
import java.util.Set;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RestController;

/** オンライン状態（docs/api.md 2.2） */
@RestController
class PresenceController {

  private final PresenceService presence;

  PresenceController(PresenceService presence) {
    this.presence = presence;
  }

  record Presence(Set<Long> userIds) {}

  @GetMapping("/api/workspaces/{workspaceId}/presence")
  Presence online(@PathVariable long workspaceId, Authentication authentication) {
    return new Presence(presence.online(workspaceId, Long.parseLong(authentication.getName())));
  }
}
