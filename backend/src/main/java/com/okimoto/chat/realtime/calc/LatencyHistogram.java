package com.okimoto.chat.realtime.calc;

import java.util.concurrent.atomic.AtomicLongArray;

/**
 * かかった時間を1ミリ秒ごとに数え、真ん中・95%・最大を出す（docs/infrastructure.md 5章、N-52）。1件ずつ覚えないので、知らせが増えてもメモリは増えない。
 * 10秒以上は10秒として数える
 */
public class LatencyHistogram {

  private static final int MAX_MS = 10_000;

  private final AtomicLongArray counts = new AtomicLongArray(MAX_MS + 1);

  /**
   * まとめ（時間はミリ秒）
   *
   * @param count 数えた件数
   */
  public record Summary(long count, int p50, int p95, int max) {}

  public void add(long ms) {
    counts.incrementAndGet((int) Math.clamp(ms, 0, MAX_MS));
  }

  /** これまでの分をまとめ、0から数え直す */
  public Summary drain() {
    long[] taken = new long[MAX_MS + 1];
    long total = 0;
    int max = 0;
    for (int ms = 0; ms <= MAX_MS; ms++) {
      taken[ms] = counts.getAndSet(ms, 0);
      total += taken[ms];
      if (taken[ms] > 0) {
        max = ms;
      }
    }
    return new Summary(total, percentile(taken, total, 50), percentile(taken, total, 95), max);
  }

  /** 速いほうから数えて、全体の {@code percent}% に届いたところの時間 */
  private static int percentile(long[] counts, long total, int percent) {
    long needed = Math.ceilDiv(total * percent, 100L);
    int ms = 0;
    for (long seen = counts[0]; seen < needed; seen += counts[ms]) {
      ms++;
    }
    return ms;
  }
}
