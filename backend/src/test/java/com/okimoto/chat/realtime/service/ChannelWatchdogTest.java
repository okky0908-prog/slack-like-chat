package com.okimoto.chat.realtime.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;

import com.okimoto.chat.realtime.redis.Envelope;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;

/**
 * 購読が生きているかを、自分あての確認で確かめる（docs/redis.md 7章「切れたことに気づく」）。間隔ごとに確認を出し、決めた時間戻ってこなければ、購読をつなぎ直す。
 *
 * <p>時計は偽物にして進める
 */
class ChannelWatchdogTest {

  private static final Duration TIMEOUT = Duration.ofSeconds(30);

  private final MutableClock clock = new MutableClock();
  private final List<String> pings = new CopyOnWriteArrayList<>();
  private final AtomicInteger resubscribed = new AtomicInteger();
  private boolean pingFails;
  private final ChannelWatchdog watchdog =
      new ChannelWatchdog(
          "server-a",
          serverId -> {
            if (pingFails) {
              throw new IllegalStateException("Redis に出せない");
            }
            pings.add(serverId);
          },
          resubscribed::incrementAndGet,
          clock,
          Duration.ofSeconds(10),
          TIMEOUT);

  @Test
  void 確かめるたびに_自分の名前で確認を出す() {
    watchdog.tick();
    watchdog.tick();

    assertThat(pings).containsExactly("server-a", "server-a");
  }

  @Test
  void 自分の確認が戻っていれば_時間がたってもつなぎ直さない() {
    for (int i = 0; i < 10; i++) {
      clock.advance(Duration.ofSeconds(10));
      watchdog.observe(ping("server-a"));
      watchdog.tick();
    }

    assertThat(resubscribed).hasValue(0);
  }

  @Test
  void 戻ってこないまま_決めた時間ちょうどでは_つなぎ直さない() {
    clock.advance(TIMEOUT);
    watchdog.tick();

    assertThat(resubscribed).hasValue(0);
  }

  @Test
  void 戻ってこないまま_決めた時間を過ぎると_1回つなぎ直し_そこから数え直す() {
    clock.advance(TIMEOUT.plusMillis(1));
    watchdog.tick();
    watchdog.tick();
    assertThat(resubscribed).hasValue(1);

    clock.advance(TIMEOUT.plusMillis(1));
    watchdog.tick();
    assertThat(resubscribed).hasValue(2);
  }

  @Test
  void ほかのサーバーの確認と_ふつうの知らせは_数えない() {
    clock.advance(Duration.ofSeconds(20));
    watchdog.observe(ping("server-b"));
    watchdog.observe(new Envelope(List.of(1L), "post.changed", Map.of("server", "server-a")));
    clock.advance(Duration.ofSeconds(11));

    watchdog.tick();

    assertThat(resubscribed).hasValue(1);
  }

  @Test
  void 確認を出せなくても_戻ってこない時間は数える() {
    pingFails = true;
    clock.advance(TIMEOUT.plusMillis(1));

    watchdog.tick();

    assertThat(resubscribed).hasValue(1);
  }

  @Test
  void 確認の知らせは_誰にも届けない形で出す() {
    var envelope = ChannelWatchdog.pingEnvelope("server-a");

    assertThat(envelope.userIds()).isEmpty();
    assertThat(watchdog.isOwnPing(envelope)).isTrue();
  }

  @Test
  void 動かし始めると_間隔ごとに確認を出し_止めると止まる() {
    var running =
        new ChannelWatchdog(
            "server-a",
            pings::add,
            resubscribed::incrementAndGet,
            Clock.systemUTC(),
            Duration.ofMillis(20),
            TIMEOUT);

    running.start();
    running.start();
    try {
      assertThat(running.isRunning()).isTrue();
      await().atMost(Duration.ofSeconds(5)).until(() -> pings.size() >= 3);
    } finally {
      running.stop();
      running.stop();
    }

    assertThat(running.isRunning()).isFalse();
  }

  private static Envelope ping(String serverId) {
    return ChannelWatchdog.pingEnvelope(serverId);
  }

  /** 進められる時計 */
  private static final class MutableClock extends Clock {
    private Instant now = Instant.parse("2026-12-19T00:00:00Z");

    void advance(Duration duration) {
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
  }
}
