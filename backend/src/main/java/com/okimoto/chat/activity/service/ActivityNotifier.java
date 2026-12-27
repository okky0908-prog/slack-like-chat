package com.okimoto.chat.activity.service;

import com.okimoto.chat.activity.repository.ActivityRepository;
import com.okimoto.chat.activity.repository.ActivityRepository.Counts;
import com.okimoto.chat.realtime.redis.EventPublisher;
import java.util.Collection;
import java.util.List;
import java.util.Map;
import org.springframework.stereotype.Component;

/** 「メンションと返信」の数が変わった人に、今の数を知らせる（docs/api.md 4.3 の {@code activity.changed}）。確定したあとに呼ぶ */
@Component
public class ActivityNotifier {

  private static final Counts NONE = new Counts(0, 0);

  private final ActivityRepository activity;
  private final EventPublisher events;

  public ActivityNotifier(ActivityRepository activity, EventPublisher events) {
    this.activity = activity;
    this.events = events;
  }

  public void changed(long workspaceId, long conversationId, Collection<Long> userIds) {
    if (userIds.isEmpty()) {
      return;
    }
    Map<Long, Counts> counts = activity.counts(workspaceId, conversationId, userIds);
    for (long userId : userIds) {
      Counts count = counts.getOrDefault(userId, NONE);
      events.publish(
          List.of(userId),
          "activity.changed",
          Map.of(
              "workspaceId",
              workspaceId,
              "conversationId",
              conversationId,
              "mentionCount",
              count.mentionCount(),
              "activityUnreadCount",
              count.total()));
    }
  }
}
