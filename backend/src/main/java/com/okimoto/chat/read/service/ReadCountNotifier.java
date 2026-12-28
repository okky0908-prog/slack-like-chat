package com.okimoto.chat.read.service;

import com.okimoto.chat.read.repository.ReadCountRepository;
import com.okimoto.chat.realtime.redis.EventPublisher;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.concurrent.ConcurrentHashMap;
import org.jspecify.annotations.Nullable;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.dao.DataAccessException;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/**
 * 相手の既読の数を、書いた人だけに知らせる（docs/api.md 4.3 の {@code post.readCounts}）。
 *
 * <p>1つの投稿を大勢が続けて読むので、会話ごとに1秒分をまとめる。送れなかった分は、画面の取りこぼしの確認（F-40）で補う
 */
@Component
public class ReadCountNotifier {

  private static final Logger log = LoggerFactory.getLogger(ReadCountNotifier.class);

  /** 一度に知らせる投稿の数。それより古い投稿の数は、開き直したときに取る */
  private static final int MAX_POSTS = 100;

  /** 本体（{@code rootId} が null）か、スレッド */
  private record Place(long conversationId, @Nullable Long rootId) {}

  /** 読んだ位置が動いた範囲。{@code after} より後、{@code to} まで */
  private record Range(long after, long to) {
    Range with(Range other) {
      return new Range(Math.min(after, other.after), Math.max(to, other.to));
    }
  }

  private final ReadCountRepository counts;
  private final EventPublisher events;
  private final Map<Place, Range> waiting = new ConcurrentHashMap<>();

  public ReadCountNotifier(ReadCountRepository counts, EventPublisher events) {
    this.counts = counts;
    this.events = events;
  }

  /** だれかの読んだ位置が、{@code after} から {@code to} に進んだ */
  public void advanced(long conversationId, @Nullable Long rootId, long after, long to) {
    if (after < to) {
      waiting.merge(new Place(conversationId, rootId), new Range(after, to), Range::with);
    }
  }

  @Scheduled(fixedDelay = 1_000)
  void send() {
    for (Place place : waiting.keySet()) {
      // 取り除くのはここだけなので、必ずある
      Range range = Objects.requireNonNull(waiting.remove(place));
      try {
        send(place, range);
      } catch (DataAccessException e) {
        log.warn("既読の数を知らせられなかった（会話の ID：{}）", place.conversationId(), e);
      }
    }
  }

  private void send(Place place, Range range) {
    counts
        .byAuthor(place.conversationId(), place.rootId(), range.after(), range.to(), MAX_POSTS)
        .forEach((author, readCounts) ->
            events.publish(
                List.of(author),
                "post.readCounts",
                Map.of("conversationId", place.conversationId(), "readCounts", readCounts)));
  }
}
