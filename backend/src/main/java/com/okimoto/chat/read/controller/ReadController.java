package com.okimoto.chat.read.controller;

import com.okimoto.chat.read.calc.ReadState;
import com.okimoto.chat.read.service.ReadService;
import org.jspecify.annotations.Nullable;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;

/** 既読（docs/api.md 2.6） */
@RestController
public class ReadController {

  private final ReadService reads;

  public ReadController(ReadService reads) {
    this.reads = reads;
  }

  /** 本体をここまで表示した。前には戻らない */
  @PutMapping("/api/conversations/{conversationId}/read")
  ReadState read(
      @PathVariable long conversationId, @RequestBody ReadTo body, Authentication authentication) {
    return reads.read(conversationId, userId(authentication), body.seq());
  }

  /** この投稿から未読にする */
  @PutMapping("/api/conversations/{conversationId}/unread-from")
  ReadState unreadFrom(
      @PathVariable long conversationId,
      @RequestBody UnreadFrom body,
      Authentication authentication) {
    return reads.unreadFrom(conversationId, userId(authentication), body.postId());
  }

  private static long userId(Authentication authentication) {
    return Long.parseLong(authentication.getName());
  }

  record ReadTo(@Nullable Long seq) {}

  record UnreadFrom(@Nullable Long postId) {}
}
