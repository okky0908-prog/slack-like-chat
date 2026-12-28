package com.okimoto.chat.realtime.websocket;

import com.okimoto.chat.realtime.calc.LatencyHistogram;
import java.time.Clock;
import org.jspecify.annotations.Nullable;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.messaging.Message;
import org.springframework.messaging.MessageChannel;
import org.springframework.messaging.MessageHandler;
import org.springframework.messaging.support.ExecutorChannelInterceptor;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/**
 * このサーバーの、WebSocket の接続の数と、配信にかかった時間を、決まった間隔でログに出す（docs/infrastructure.md 5章、N-52）。
 *
 * <ul>
 *   <li>時間は、知らせを出した時刻（{@code Envelope.publishedAt}。保存が確定した直後）から、WebSocket に書き終えた時刻まで
 *   <li>数字は JSON のログの項目にも入れる。AWS では、CloudWatch がここから数える
 * </ul>
 */
@Component
public class RealtimeStats implements ExecutorChannelInterceptor {

  /** 知らせを出した時刻を運ぶ、サーバーの中だけの印。画面へは送られない */
  static final String PUBLISHED_AT = "chatPublishedAt";

  private static final Logger log = LoggerFactory.getLogger(RealtimeStats.class);

  private final ConnectionRegistry registry;
  private final Clock clock;
  private final LatencyHistogram latencies = new LatencyHistogram();

  public RealtimeStats(ConnectionRegistry registry, Clock clock) {
    this.registry = registry;
    this.clock = clock;
  }

  /** 画面への送信が1件終わった */
  @Override
  public void afterMessageHandled(
      Message<?> message, MessageChannel channel, MessageHandler handler, @Nullable Exception e) {
    if (e == null && message.getHeaders().get(PUBLISHED_AT) instanceof Long publishedAt) {
      latencies.add(clock.millis() - publishedAt);
    }
  }

  public int connections() {
    return registry.size();
  }

  /** 前に出したときからの分を出す */
  @Scheduled(
      fixedRateString = "${app.websocket.stats-interval}",
      initialDelayString = "${app.websocket.stats-interval}")
  public void report() {
    int connections = connections();
    var delivery = latencies.drain();
    log.atInfo()
        .addKeyValue("connections", connections)
        .addKeyValue("deliveries", delivery.count())
        .addKeyValue("delivery_p50_ms", delivery.p50())
        .addKeyValue("delivery_p95_ms", delivery.p95())
        .addKeyValue("delivery_max_ms", delivery.max())
        .log(
            "realtime_stats connections={} deliveries={} p50={}ms p95={}ms max={}ms",
            connections,
            delivery.count(),
            delivery.p50(),
            delivery.p95(),
            delivery.max());
  }
}
