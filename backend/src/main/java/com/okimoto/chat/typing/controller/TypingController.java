package com.okimoto.chat.typing.controller;

import com.okimoto.chat.typing.calc.TypingLimit;
import com.okimoto.chat.typing.service.TypingService;
import java.security.Principal;
import java.time.Clock;
import java.util.Map;
import org.jspecify.annotations.Nullable;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.messaging.converter.MessageConversionException;
import org.springframework.messaging.handler.annotation.Header;
import org.springframework.messaging.handler.annotation.MessageExceptionHandler;
import org.springframework.messaging.handler.annotation.MessageMapping;
import org.springframework.messaging.simp.SimpMessageHeaderAccessor;
import org.springframework.stereotype.Controller;

/** 画面から WebSocket で届く、入力中の知らせ（docs/api.md 4.2）。だめなものは、返事をせずに捨てる */
@Controller
class TypingController {

  private static final Logger log = LoggerFactory.getLogger(TypingController.class);

  private final TypingService typing;
  private final Clock clock;

  TypingController(TypingService typing, Clock clock) {
    this.typing = typing;
    this.clock = clock;
  }

  record Typing(@Nullable Long conversationId, @Nullable Long rootPostId) {}

  @MessageMapping("/typing")
  void typing(
      Typing body,
      Principal user,
      @Header(SimpMessageHeaderAccessor.SESSION_ATTRIBUTES) Map<String, Object> connection) {
    var limit =
        (TypingLimit)
            connection.computeIfAbsent(TypingLimit.class.getName(), key -> new TypingLimit());
    if (body.conversationId() != null && limit.allow(clock.instant())) {
      typing.typing(Long.parseLong(user.getName()), body.conversationId(), body.rootPostId());
    }
  }

  @MessageExceptionHandler
  void unreadable(MessageConversionException e) {
    log.debug("読めない入力中の知らせを捨てた", e);
  }
}
