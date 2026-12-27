package com.okimoto.chat.read.service;

import com.okimoto.chat.activity.service.ActivityNotifier;
import com.okimoto.chat.common.calc.FieldError;
import com.okimoto.chat.common.service.ApiException;
import com.okimoto.chat.read.calc.ReadState;
import com.okimoto.chat.read.repository.ReadRepository;
import com.okimoto.chat.read.repository.ReadRepository.Update;
import com.okimoto.chat.realtime.redis.EventPublisher;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.jspecify.annotations.Nullable;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

/** 既読の管理（docs/api.md 2.6、docs/features.md F-52）。変わったら、本人の画面すべてと、投稿を読まれた人に知らせる */
@Service
public class ReadService {

  private final ReadRepository reads;
  private final EventPublisher events;
  private final ActivityNotifier notifier;
  private final ReadCountNotifier counts;

  public ReadService(
      ReadRepository reads,
      EventPublisher events,
      ActivityNotifier notifier,
      ReadCountNotifier counts) {
    this.counts = counts;
    this.reads = reads;
    this.notifier = notifier;
    this.events = events;
  }

  /**
   * 本体をここまで読んだ
   *
   * @throws ApiException 番号がない（400）。会話がない・見られない（404）
   */
  public ReadState read(long conversationId, long userId, @Nullable Long seq) {
    return updated(userId, reads.read(conversationId, userId, required("seq", seq)));
  }

  /**
   * この投稿から未読にする
   *
   * @throws ApiException 投稿の ID がない（400）。会話がない・見られない、本体の消えていない投稿でない（404）
   */
  public ReadState unreadFrom(long conversationId, long userId, @Nullable Long postId) {
    return updated(userId, reads.unreadFrom(conversationId, userId, required("postId", postId)));
  }

  private static long required(String field, @Nullable Long value) {
    if (value == null) {
      throw ApiException.validation(List.of(new FieldError(field, "REQUIRED")));
    }
    return value;
  }

  private ReadState updated(long userId, Optional<Update> result) {
    Update update = result.orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "NOT_FOUND"));
    ReadState state = update.state();
    if (update.changed()) {
      events.publish(
          List.of(userId),
          "read.changed",
          Map.of(
              "workspaceId", state.workspaceId(),
              "conversationId", state.conversationId(),
              "readSeq", state.readSeq(),
              "lastSeq", state.lastSeq(),
              "unreadCount", state.unreadCount(),
              "rewound", state.rewound()));
    }
    counts.advanced(state.conversationId(), null, update.before(), state.readSeq());
    if (update.activityChanged()) {
      notifier.changed(state.workspaceId(), state.conversationId(), List.of(userId));
    }
    return state;
  }
}
