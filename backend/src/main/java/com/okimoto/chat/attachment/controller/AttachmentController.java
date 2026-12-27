package com.okimoto.chat.attachment.controller;

import com.okimoto.chat.attachment.calc.Attachment;
import com.okimoto.chat.attachment.service.AttachmentService;
import com.okimoto.chat.attachment.service.AttachmentService.Declared;
import com.okimoto.chat.attachment.service.AttachmentService.Issued;
import java.time.Duration;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/** 添付（docs/api.md 2.5） */
@RestController
public class AttachmentController {

  /** 転送先（15分で切れる）を、ブラウザが使い回してよい時間。期限より短くする */
  static final Duration REDIRECT_CACHE = Duration.ofMinutes(10);

  private final AttachmentService attachments;

  public AttachmentController(AttachmentService attachments) {
    this.attachments = attachments;
  }

  @PostMapping("/api/conversations/{conversationId}/attachments")
  @ResponseStatus(HttpStatus.CREATED)
  Issued issue(
      @PathVariable long conversationId,
      @RequestBody Declared body,
      Authentication authentication) {
    return attachments.issue(conversationId, userId(authentication), body);
  }

  @PostMapping("/api/attachments/{id}/completion")
  Attachment complete(@PathVariable long id, Authentication authentication) {
    return attachments.complete(id, userId(authentication));
  }

  @DeleteMapping("/api/attachments/{id}")
  @ResponseStatus(HttpStatus.NO_CONTENT)
  void cancel(@PathVariable long id, Authentication authentication) {
    attachments.cancel(id, userId(authentication));
  }

  /** 署名付き URL へ転送する */
  @GetMapping("/api/attachments/{id}/file")
  ResponseEntity<Void> file(@PathVariable long id, Authentication authentication) {
    return ResponseEntity.status(HttpStatus.FOUND)
        .location(attachments.link(id, userId(authentication)))
        .cacheControl(CacheControl.maxAge(REDIRECT_CACHE).cachePrivate())
        .build();
  }

  private static long userId(Authentication authentication) {
    return Long.parseLong(authentication.getName());
  }
}
