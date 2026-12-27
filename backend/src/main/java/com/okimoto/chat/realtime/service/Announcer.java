package com.okimoto.chat.realtime.service;

import com.okimoto.chat.profile.calc.UserSummary;
import com.okimoto.chat.realtime.redis.EventPublisher;
import com.okimoto.chat.realtime.repository.ChangeRepository;
import com.okimoto.chat.realtime.repository.ChangeRepository.ChannelInfo;
import java.util.Collection;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import org.jspecify.annotations.Nullable;
import org.springframework.stereotype.Service;

/**
 * 人・ワークスペース・チャンネルの変化を知らせる（docs/api.md 4.3）。変える操作が確定したあとに呼ぶ。
 *
 * <ul>
 *   <li>中身は ID だけにし、画面が一覧を取り直す。見える範囲は、取り直すときの API が決める
 *   <li>見られなくなった人への知らせ（{@code …removed}）だけは、取り直しても理由が分からないので、名前と理由を入れる
 *   <li>宛先や名前は、変えたあとでは読めないことがあるので、変える前に {@link #before()} で読んでおく。読んでから確定するまでの間に入った人には届かないが、
 *       画面の取りこぼしの確認で分かる（F-40）
 * </ul>
 */
@Service
public class Announcer {

  /** 見られなくなった理由 */
  public enum Reason {
    KICKED,
    REMOVED,
    LEFT,
    DELETED
  }

  private final EventPublisher events;
  private final ChangeRepository changes;

  public Announcer(EventPublisher events, ChangeRepository changes) {
    this.events = events;
    this.changes = changes;
  }

  /** 変える前の姿を読む */
  public ChangeRepository before() {
    return changes;
  }

  /** 名前・役割が変わった */
  public void workspaceChanged(long workspaceId) {
    toWorkspace(workspaceId, "workspace.changed");
  }

  /** メンバーが増えた・減った */
  public void membersChanged(long workspaceId) {
    toWorkspace(workspaceId, "workspace.membersChanged");
  }

  /** パブリックチャンネルの一覧が変わった */
  public void channelsChanged(long workspaceId) {
    toWorkspace(workspaceId, "workspace.channelsChanged");
  }

  private void toWorkspace(long workspaceId, String type) {
    events.publishToWorkspace(workspaceId, type, Map.of("workspaceId", workspaceId));
  }

  /** {@code userIds} の人が、ワークスペースを見られなくなった */
  public void workspaceRemoved(
      long workspaceId, String name, Reason reason, long byUserId, Collection<Long> userIds) {
    events.publish(
        userIds,
        "workspace.removed",
        Map.of(
            "workspaceId",
            workspaceId,
            "name",
            name,
            "reason",
            reason.name().toLowerCase(Locale.ROOT),
            "byUserId",
            byUserId));
  }

  /** {@code userIds} の人の一覧に、会話が増えた */
  public void conversationAdded(long workspaceId, long conversationId, Collection<Long> userIds) {
    events.publish(
        userIds,
        "conversation.added",
        Map.of("workspaceId", workspaceId, "conversationId", conversationId));
  }

  /**
   * チャンネルの中身か参加者が変わった。参加者に知らせ、パブリックなら、一覧を見ている全員にも知らせる（プライベートの変化は、参加していない人に感づかせない）
   *
   * @param before 変える前のチャンネル
   */
  public void channelChanged(@Nullable ChannelInfo before) {
    ChannelInfo channel = Objects.requireNonNull(before);
    events.publishToConversation(
        channel.conversationId(),
        "conversation.changed",
        Map.of("workspaceId", channel.workspaceId(), "conversationId", channel.conversationId()));
    if (!channel.isPrivate()) {
      channelsChanged(channel.workspaceId());
    }
  }

  /** 本人がミュートを切り替えた。ほかの人には知らせない（AC-F55-3） */
  public void channelMuted(long workspaceId, long conversationId, long userId) {
    events.publish(
        List.of(userId),
        "conversation.changed",
        Map.of("workspaceId", workspaceId, "conversationId", conversationId));
  }

  /** {@code userIds} の人が、チャンネルを見られなくなった。残った人への知らせは {@link #channelChanged} で行う */
  public void channelRemoved(
      @Nullable ChannelInfo before, Reason reason, long byUserId, Collection<Long> userIds) {
    ChannelInfo channel = Objects.requireNonNull(before);
    events.publish(
        userIds,
        "conversation.removed",
        Map.of(
            "workspaceId",
            channel.workspaceId(),
            "conversationId",
            channel.conversationId(),
            "name",
            channel.name(),
            "reason",
            reason.name().toLowerCase(Locale.ROOT),
            "byUserId",
            byUserId));
  }

  /** 表示名・アバターなどが変わった・退会した */
  public void userChanged(long userId, UserSummary user, List<Long> userIds) {
    events.publish(userIds, "user.changed", Map.of("userId", userId, "user", user));
  }
}
