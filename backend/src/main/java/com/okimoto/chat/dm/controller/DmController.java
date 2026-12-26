package com.okimoto.chat.dm.controller;

import com.okimoto.chat.dm.calc.Dm;
import com.okimoto.chat.dm.service.DmService;
import com.okimoto.chat.dm.service.DmService.Opened;
import com.okimoto.chat.profile.calc.UserSummary;
import java.util.Map;
import org.jspecify.annotations.Nullable;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;

/** DM（docs/api.md 2.3） */
@RestController
public class DmController {

  private final DmService dms;

  public DmController(DmService dms) {
    this.dms = dms;
  }

  /** 相手との DM を開く。なければ作る。何度送っても同じ DM になるので、いつも 200 */
  @PostMapping("/api/workspaces/{workspaceId}/dms")
  DmResponse open(
      @PathVariable long workspaceId, @RequestBody Partner body, Authentication authentication) {
    return response(dms.open(workspaceId, userId(authentication), body.userId()));
  }

  /** 1つの DM */
  @GetMapping("/api/dms/{conversationId}")
  DmResponse find(@PathVariable long conversationId, Authentication authentication) {
    return response(dms.find(conversationId, userId(authentication)));
  }

  private static DmResponse response(Opened opened) {
    Dm dm = opened.dm();
    return new DmResponse(
        dm.conversationId(), dm.workspaceId(), dm.partnerId(), dm.partnerLeft(), opened.users());
  }

  private static long userId(Authentication authentication) {
    return Long.parseLong(authentication.getName());
  }

  record Partner(@Nullable Long userId) {}

  record DmResponse(
      long conversationId,
      long workspaceId,
      long partnerId,
      boolean partnerLeft,
      Map<Long, UserSummary> users) {}
}
