package com.okimoto.chat.typing.calc;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Instant;
import org.junit.jupiter.api.Test;

class TypingLimitTest {

  @Test
  void AC_F61_3_前に通してから3秒たつまでは通さない() {
    var limit = new TypingLimit();
    Instant start = Instant.parse("2026-12-27T00:00:00Z");

    assertThat(limit.allow(start)).isTrue();
    assertThat(limit.allow(start.plusMillis(2999))).isFalse();
    assertThat(limit.allow(start.plusMillis(3000))).isTrue();
    assertThat(limit.allow(start.plusMillis(5999))).isFalse();
  }
}
