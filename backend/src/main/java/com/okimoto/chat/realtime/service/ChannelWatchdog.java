package com.okimoto.chat.realtime.service;

import com.okimoto.chat.realtime.redis.Envelope;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.function.Consumer;
import org.jspecify.annotations.Nullable;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.SmartLifecycle;
import org.springframework.scheduling.concurrent.ThreadPoolTaskScheduler;

/**
 * {@code chat:events} の購読が生きているかを、自分あての確認で確かめる（docs/redis.md 7章「切れたことに気づく」）。
 *
 * <p>受け取るだけの接続は、Redis が切り替わったり応えなくなったりしても、切れたことに気づかない場合がある。間隔ごとに自分の名前で確認を出し、決めた時間戻ってこなければ、購読をつなぎ直す。
 * Redis
 * に書けない間は、つなぎ直さない（つながらないまま始めると、購読の部品が自分を待って止まり、戻ったあとも知らせを受け取れなくなることがある）。書けるようになった最初の1回で、必ずつなぎ直す。
 * つなぎ直したら、購読の部品が知らせ、画面へ {@code resync} を送る（{@code RealtimeRedisConfig}）。
 *
 * <p>Spring が起動の最後に動かし始め、終わるときに止める
 */
public class ChannelWatchdog implements SmartLifecycle {

  /** 確認の知らせの種類。宛先の人はいない（画面には届かない） */
  static final String PING = "server.ping";

  /** つなぎ直すときのログの文言（テストは、この文言が出るのを待つ） */
  public static final String RESUBSCRIBING = "chat:events の購読をつなぎ直す";

  /** 確認を出せなかったときのログの文言（テストは、この文言が出るのを待つ） */
  public static final String PING_FAILED = "確認の知らせを出せなかった";

  private static final Logger log = LoggerFactory.getLogger(ChannelWatchdog.class);

  private final String serverId;
  private final Consumer<String> sendPing;
  private final Runnable resubscribe;
  private final Clock clock;
  private final Duration interval;
  private final Duration timeout;
  private volatile Instant lastSeen;

  /** Redis に書けなかったか。見張りのスレッドだけが使う */
  private boolean down;

  private @Nullable ThreadPoolTaskScheduler scheduler;

  /**
   * @param serverId このサーバーの名前（起動ごとに変わる）
   * @param sendPing 確認の知らせを出す（引数はこのサーバーの名前）。出せなければ例外を投げる
   * @param resubscribe 購読をつなぎ直す
   * @param interval 確認を出す間隔
   * @param timeout 確認が戻ってこないとみなす時間
   */
  public ChannelWatchdog(
      String serverId,
      Consumer<String> sendPing,
      Runnable resubscribe,
      Clock clock,
      Duration interval,
      Duration timeout) {
    this.serverId = serverId;
    this.sendPing = sendPing;
    this.resubscribe = resubscribe;
    this.clock = clock;
    this.interval = interval;
    this.timeout = timeout;
    this.lastSeen = clock.instant();
  }

  /** 確認の知らせ */
  public static Envelope pingEnvelope(String serverId) {
    return new Envelope(List.of(), PING, Map.of("server", serverId));
  }

  public boolean isOwnPing(Envelope envelope) {
    return PING.equals(envelope.type()) && serverId.equals(envelope.data().get("server"));
  }

  /** 購読から届いた知らせを見る。自分の確認なら、戻ってきた時刻を覚える */
  public void observe(Envelope envelope) {
    if (isOwnPing(envelope)) {
      lastSeen = clock.instant();
    }
  }

  /** 確認を出し、戻ってこない時間が決めた時間を過ぎているか、Redis が止まったあと戻ってきたなら、つなぎ直す */
  public void tick() {
    try {
      sendPing.accept(serverId);
    } catch (RuntimeException e) {
      down = true;
      log.warn("{}: {}", PING_FAILED, e.getMessage());
      return;
    }
    Instant now = clock.instant();
    if (down) {
      down = false;
      log.warn("Redis に書けるようになったので、{}", RESUBSCRIBING);
      lastSeen = now;
      resubscribe.run();
    } else if (Duration.between(lastSeen, now).compareTo(timeout) > 0) {
      log.warn("確認の知らせが {} 戻ってこないので、{}", timeout, RESUBSCRIBING);
      lastSeen = now;
      resubscribe.run();
    }
  }

  @Override
  public synchronized void start() {
    if (scheduler == null) {
      lastSeen = clock.instant();
      scheduler = new ThreadPoolTaskScheduler();
      scheduler.setThreadNamePrefix("channel-watchdog-");
      scheduler.initialize();
      scheduler.scheduleWithFixedDelay(this::tick, interval);
    }
  }

  @Override
  public synchronized void stop() {
    if (scheduler != null) {
      scheduler.shutdown();
      scheduler = null;
    }
  }

  @Override
  public synchronized boolean isRunning() {
    return scheduler != null;
  }
}
