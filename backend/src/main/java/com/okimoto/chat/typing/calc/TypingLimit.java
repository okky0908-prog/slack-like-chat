package com.okimoto.chat.typing.calc;

import java.time.Duration;
import java.time.Instant;
import org.jspecify.annotations.Nullable;

/** 入力中の知らせを、3秒に1回までにする（N-21）。接続ごとに1つ持つ */
public final class TypingLimit {

  private static final Duration INTERVAL = Duration.ofSeconds(3);

  private @Nullable Instant last;

  /** 通してよいか。通さないものは、数えない */
  public synchronized boolean allow(Instant now) {
    if (last != null && now.isBefore(last.plus(INTERVAL))) {
      return false;
    }
    last = now;
    return true;
  }
}
