package com.okimoto.chat.activity.service;

import com.okimoto.chat.activity.calc.ActivityItem;
import com.okimoto.chat.activity.repository.ActivityRepository;
import com.okimoto.chat.activity.repository.ActivityRepository.Listed;
import com.okimoto.chat.activity.repository.ActivityRepository.Place;
import com.okimoto.chat.activity.repository.ActivityRepository.ThreadRead;
import com.okimoto.chat.common.calc.FieldError;
import com.okimoto.chat.common.service.ApiException;
import com.okimoto.chat.post.service.PostService;
import com.okimoto.chat.profile.calc.UserSummary;
import com.okimoto.chat.read.service.ReadCountNotifier;
import java.util.List;
import java.util.Map;
import org.jspecify.annotations.Nullable;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

/** メンションと返信の一覧と既読（docs/api.md 2.6、docs/features.md F-51・F-53・F-54） */
@Service
public class ActivityService {

  /** 一度に返す数（docs/features.md F-54） */
  private static final int PAGE_SIZE = 20;

  private final ActivityRepository activity;
  private final PostService posts;
  private final ActivityNotifier notifier;
  private final ReadCountNotifier counts;

  public ActivityService(
      ActivityRepository activity,
      PostService posts,
      ActivityNotifier notifier,
      ReadCountNotifier counts) {
    this.counts = counts;
    this.activity = activity;
    this.posts = posts;
    this.notifier = notifier;
  }

  /** 一覧と、投稿に出てくる人 */
  public record ActivityList(
      List<ActivityItem> items, Map<Long, UserSummary> users, boolean hasMore) {}

  /**
   * 新しい順に20件まで。読んだことにはしない
   *
   * @param olderThan 続きを取るなら、前に返した最後の投稿の ID
   * @throws ApiException ワークスペースのメンバーでない（404）
   */
  public ActivityList list(long workspaceId, long userId, @Nullable Long olderThan) {
    Listed listed =
        activity
            .list(workspaceId, userId, olderThan, PAGE_SIZE)
            .orElseThrow(ActivityService::notFound);
    return new ActivityList(
        listed.items(),
        posts.users(listed.items().stream().map(ActivityItem::post).toList()),
        listed.hasMore());
  }

  /** ワークスペースの未読の数（100まで）。メンバーかは、呼ぶ側で確かめておく */
  public int unread(long workspaceId, long userId) {
    return activity.unread(workspaceId, userId);
  }

  /** 1件を既読にする。ない・もう既読なら、何もしない */
  public void read(long postId, long userId) {
    activity.read(postId, userId).ifPresent(place -> changed(place, userId));
  }

  /**
   * スレッドをここまで読んだ
   *
   * @throws ApiException 番号がない（400）。元の投稿がない・見られない（404）
   */
  public void readThread(long rootId, long userId, @Nullable Long seq) {
    if (seq == null) {
      throw ApiException.validation(List.of(new FieldError("seq", "REQUIRED")));
    }
    ThreadRead read =
        activity.readThread(rootId, userId, seq).orElseThrow(ActivityService::notFound);
    counts.advanced(read.place().conversationId(), rootId, read.before(), read.position());
    if (read.changed()) {
      changed(read.place(), userId);
    }
  }

  private void changed(Place place, long userId) {
    notifier.changed(place.workspaceId(), place.conversationId(), List.of(userId));
  }

  private static ApiException notFound() {
    return new ApiException(HttpStatus.NOT_FOUND, "NOT_FOUND");
  }
}
