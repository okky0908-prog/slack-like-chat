package com.okimoto.chat.support;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Primary;

/**
 * 進められる時計（docs/test-plan.md 7章。期限を、本物の時間を待たずに確かめる）。
 *
 * <p>アプリの時計（{@code common.config.ClockConfig}）を差し替えるときは、{@code @Import(TestClock.Config.class)}
 * を付け、 {@code @Autowired TestClock} で受け取って進める。テストは順に流れる（並列にしていない）ので、ほかのテストの途中で進むことはない
 */
public final class TestClock extends Clock {

  private volatile Instant now;

  public TestClock(Instant start) {
    this.now = start;
  }

  public void advance(Duration duration) {
    now = now.plus(duration);
  }

  @Override
  public ZoneId getZone() {
    return ZoneOffset.UTC;
  }

  @Override
  public Clock withZone(ZoneId zone) {
    return this;
  }

  @Override
  public Instant instant() {
    return now;
  }

  /** アプリの時計を、今の時刻から始まる {@link TestClock} にする */
  @TestConfiguration(proxyBeanMethods = false)
  public static class Config {

    @Bean
    @Primary
    TestClock testClock() {
      return new TestClock(Instant.now());
    }
  }
}
