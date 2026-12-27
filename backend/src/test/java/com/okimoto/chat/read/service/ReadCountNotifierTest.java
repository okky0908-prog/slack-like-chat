package com.okimoto.chat.read.service;

import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoMoreInteractions;
import static org.mockito.Mockito.when;

import com.okimoto.chat.read.repository.ReadCountRepository;
import com.okimoto.chat.realtime.redis.EventPublisher;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;

/** 相手の既読の知らせのまとめ方（docs/api.md 4.3） */
class ReadCountNotifierTest {

  private final ReadCountRepository counts = mock(ReadCountRepository.class);
  private final EventPublisher events = mock(EventPublisher.class);
  private final ReadCountNotifier notifier = new ReadCountNotifier(counts, events);

  @Test
  void 同じ場所の分は_動いた範囲を合わせて1回にまとめ_スレッドは分ける() {
    when(counts.byAuthor(3, null, 4, 12, 100)).thenReturn(Map.of(7L, Map.of(40L, 2)));

    notifier.advanced(3, null, 5, 12);
    notifier.advanced(3, null, 4, 9);
    notifier.advanced(3, 40L, 0, 11);
    notifier.send();
    notifier.send();

    verify(counts).byAuthor(3, null, 4, 12, 100);
    verify(counts).byAuthor(3, 40L, 0, 11, 100);
    verifyNoMoreInteractions(counts);
    verify(events)
        .publish(
            List.of(7L),
            "post.readCounts",
            Map.of("conversationId", 3L, "readCounts", Map.of(40L, 2)));
  }

  @Test
  void 読んだ位置が進んでいなければ_知らせない() {
    notifier.advanced(3, null, 12, 12);
    notifier.advanced(3, null, 12, 5);
    notifier.send();

    verifyNoMoreInteractions(counts, events);
  }
}
