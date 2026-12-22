package com.okimoto.chat.workspace.calc;

import java.time.Duration;
import java.time.Instant;
import java.time.temporal.ChronoUnit;

/** 招待リンクの期限（docs/features.md F-11） */
public final class InviteRules {

  /** 発行から使える長さ。この長さがたった時刻からは使えない */
  public static final Duration VALID_FOR = Duration.ofDays(7);

  private InviteRules() {}

  /** 期限。DB（timestamptz）に入る細かさ（マイクロ秒）にそろえ、見直したときに同じ値を返す */
  public static Instant expiresAt(Instant issuedAt) {
    return issuedAt.plus(VALID_FOR).truncatedTo(ChronoUnit.MICROS);
  }
}
