package com.okimoto.chat.realtime.calc;

import static org.assertj.core.api.Assertions.assertThat;

import com.okimoto.chat.realtime.calc.LatencyHistogram.Summary;
import org.junit.jupiter.api.Test;

/** 配信にかかった時間のまとめ（docs/infrastructure.md 5章、N-52） */
class LatencyHistogramTest {

  private final LatencyHistogram histogram = new LatencyHistogram();

  @Test
  void 何も記録していなければ_すべて0() {
    assertThat(histogram.drain()).isEqualTo(new Summary(0, 0, 0, 0));
  }

  @Test
  void 一件だけなら_どの値もその時間() {
    histogram.add(7);

    assertThat(histogram.drain()).isEqualTo(new Summary(1, 7, 7, 7));
  }

  @Test
  void 真ん中と95パーセントと最大を出す() {
    for (int ms = 100; ms >= 1; ms--) {
      histogram.add(ms);
    }

    assertThat(histogram.drain()).isEqualTo(new Summary(100, 50, 95, 100));
  }

  @Test
  void 割り切れないときは_その割合に届く値にする() {
    histogram.add(10);
    histogram.add(20);
    histogram.add(30);

    assertThat(histogram.drain()).isEqualTo(new Summary(3, 20, 30, 30));
  }

  @Test
  void まとめたら_次は0から数える() {
    histogram.add(5);
    histogram.drain();

    assertThat(histogram.drain().count()).isZero();
  }

  @Test
  void 十秒以上は_十秒として数える() {
    histogram.add(9_999);
    histogram.add(10_000);
    histogram.add(60_000);

    assertThat(histogram.drain()).isEqualTo(new Summary(3, 10_000, 10_000, 10_000));
  }

  @Test
  void サーバーの時計のずれで負になったら_0として数える() {
    histogram.add(-3);

    assertThat(histogram.drain()).isEqualTo(new Summary(1, 0, 0, 0));
  }
}
