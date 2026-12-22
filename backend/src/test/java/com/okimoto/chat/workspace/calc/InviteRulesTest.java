package com.okimoto.chat.workspace.calc;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Instant;
import org.junit.jupiter.api.Test;

class InviteRulesTest {

  @Test
  void AC_F11_2_期限は発行の7日後で_マイクロ秒より細かいところは切り捨てる() {
    Instant issuedAt = Instant.parse("2026-12-22T10:00:00.123456789Z");

    assertThat(InviteRules.expiresAt(issuedAt))
        .isEqualTo(Instant.parse("2026-12-29T10:00:00.123456Z"));
  }
}
