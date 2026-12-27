package com.okimoto.chat.activity.controller;

import com.okimoto.chat.activity.service.ActivityService;
import com.okimoto.chat.activity.service.ActivityService.ActivityList;
import org.jspecify.annotations.Nullable;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/** メンションと返信の一覧と既読（docs/api.md 2.6） */
@RestController
public class ActivityController {

  private final ActivityService activity;

  public ActivityController(ActivityService activity) {
    this.activity = activity;
  }

  /** {@code olderThan} は、続きを取るときの、前に返した最後の投稿の ID */
  @GetMapping("/api/workspaces/{workspaceId}/activity")
  ActivityList list(
      @PathVariable long workspaceId,
      @RequestParam(required = false) @Nullable Long olderThan,
      Authentication authentication) {
    return activity.list(workspaceId, userId(authentication), olderThan);
  }

  /** 1件を既読にする */
  @PutMapping("/api/activity/{postId}/read")
  @ResponseStatus(HttpStatus.NO_CONTENT)
  void read(@PathVariable long postId, Authentication authentication) {
    activity.read(postId, userId(authentication));
  }

  /** スレッドをここまで表示した。前には戻らない */
  @PutMapping("/api/posts/{postId}/thread-read")
  @ResponseStatus(HttpStatus.NO_CONTENT)
  void readThread(
      @PathVariable long postId, @RequestBody ReadTo body, Authentication authentication) {
    activity.readThread(postId, userId(authentication), body.seq());
  }

  private static long userId(Authentication authentication) {
    return Long.parseLong(authentication.getName());
  }

  record ReadTo(@Nullable Long seq) {}
}
