package com.okimoto.chat.read.controller;

import com.okimoto.chat.read.calc.ReadState;
import com.okimoto.chat.read.service.ReadService;
import com.okimoto.chat.read.service.ReaderService;
import com.okimoto.chat.read.service.ReaderService.Readers;
import org.jspecify.annotations.Nullable;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;

/** 既読（docs/api.md 2.6） */
@RestController
public class ReadController {

  private final ReadService reads;
  private final ReaderService readers;

  public ReadController(ReadService reads, ReaderService readers) {
    this.readers = readers;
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

  /** 自分の投稿を読んだ人 */
  @GetMapping("/api/posts/{postId}/readers")
  Readers readers(@PathVariable long postId, Authentication authentication) {
    return readers.readers(postId, userId(authentication));
  }

  private static long userId(Authentication authentication) {
    return Long.parseLong(authentication.getName());
  }

  record ReadTo(@Nullable Long seq) {}

  record UnreadFrom(@Nullable Long postId) {}
}
