package com.okimoto.chat.channel.service;

import com.okimoto.chat.channel.calc.ChannelListing;
import com.okimoto.chat.channel.calc.ChannelRules;
import com.okimoto.chat.channel.calc.SidebarChannel;
import com.okimoto.chat.channel.repository.ChannelRepository;
import com.okimoto.chat.channel.repository.ChannelRepository.Change;
import com.okimoto.chat.channel.repository.ChannelRepository.Creation;
import com.okimoto.chat.common.calc.FieldError;
import com.okimoto.chat.common.service.ApiException;
import com.okimoto.chat.realtime.repository.ChangeRepository.ChannelInfo;
import com.okimoto.chat.realtime.service.Announcer;
import com.okimoto.chat.realtime.service.Announcer.Reason;
import com.okimoto.chat.workspace.calc.Membership;
import java.util.ArrayList;
import java.util.List;
import java.util.Objects;
import org.jspecify.annotations.Nullable;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

/**
 * チャンネルの作成・一覧・参加・退出とサイドバー（docs/api.md 2.3・3.2、docs/features.md F-20・F-22・F-26）
 *
 * <p>結果の分け方は switch でなく if で書く（switch は、すべての値を書いても「どれにも当たらない」分岐が残って数えられるため）
 */
@Service
public class ChannelService {

  private final ChannelRepository channels;
  private final Announcer announcer;

  public ChannelService(ChannelRepository channels, Announcer announcer) {
    this.channels = channels;
    this.announcer = announcer;
  }

  /**
   * 作る（オーナーだけ）。作った人は参加者になる
   *
   * @throws ApiException 名前・説明が決まりの外（400）。メンバーでない（404）。オーナーでない（403）。同じ名前がある（409 {@code
   *     CHANNEL_NAME_TAKEN}）
   */
  public ChannelListing create(
      long workspaceId,
      long userId,
      @Nullable String name,
      @Nullable String description,
      @Nullable Boolean isPrivate) {
    List<FieldError> errors = new ArrayList<>(ChannelRules.nameErrors(name));
    errors.addAll(ChannelRules.descriptionErrors(description));
    if (!errors.isEmpty()) {
      throw ApiException.validation(errors);
    }
    Creation result =
        channels.create(
            workspaceId,
            userId,
            ChannelRules.normalizeName(Objects.requireNonNull(name)),
            ChannelRules.normalizeDescription(description),
            Boolean.TRUE.equals(isPrivate));
    if (result.membership() == Membership.NONE) {
      throw notFound();
    }
    if (result.membership() == Membership.MEMBER) {
      throw new ApiException(HttpStatus.FORBIDDEN, "FORBIDDEN");
    }
    if (result.nameTaken()) {
      throw new ApiException(HttpStatus.CONFLICT, "CHANNEL_NAME_TAKEN");
    }
    ChannelListing channel = Objects.requireNonNull(result.channel());
    announcer.conversationAdded(workspaceId, channel.conversationId(), List.of(userId));
    if (!channel.isPrivate()) {
      announcer.channelsChanged(workspaceId);
    }
    return channel;
  }

  /**
   * パブリックの全部と、参加しているプライベート
   *
   * @throws ApiException メンバーでない（404）
   */
  public List<ChannelListing> list(long workspaceId, long userId) {
    return channels.list(workspaceId, userId).orElseThrow(ChannelService::notFound);
  }

  /**
   * 参加しているチャンネル
   *
   * @throws ApiException メンバーでない（404）
   */
  public List<SidebarChannel> sidebar(long workspaceId, long userId) {
    return channels.sidebar(workspaceId, userId).orElseThrow(ChannelService::notFound);
  }

  /**
   * パブリックに参加する。参加済みなら何もしない
   *
   * @throws ApiException チャンネルがない・見えない（404）
   */
  public void join(long conversationId, long userId) {
    ChannelInfo channel = announcer.before().channel(conversationId);
    if (channels.join(conversationId, userId) == Change.NOT_FOUND) {
      throw notFound();
    }
    announcer.conversationAdded(
        Objects.requireNonNull(channel).workspaceId(), conversationId, List.of(userId));
    announcer.channelChanged(channel);
  }

  /**
   * ミュートを切り替え、本人の画面だけに知らせる
   *
   * @throws ApiException 値がない（400）。参加しているチャンネルでない（404）
   */
  public void mute(long conversationId, long userId, @Nullable Boolean isMuted) {
    if (isMuted == null) {
      throw ApiException.validation(List.of(new FieldError("isMuted", "REQUIRED")));
    }
    long workspaceId =
        channels.mute(conversationId, userId, isMuted).orElseThrow(ChannelService::notFound);
    announcer.channelMuted(workspaceId, conversationId, userId);
  }

  /**
   * 退出する。プライベートで参加者がいなくなれば、チャンネルを消す
   *
   * @throws ApiException 参加していない・見えない（404）。{@code #general}（409 {@code GENERAL_CHANNEL}）
   */
  public void leave(long conversationId, long userId) {
    ChannelInfo channel = announcer.before().channel(conversationId);
    Change result = channels.leave(conversationId, userId);
    if (result == Change.NOT_FOUND) {
      throw notFound();
    }
    if (result == Change.GENERAL) {
      throw new ApiException(HttpStatus.CONFLICT, "GENERAL_CHANNEL");
    }
    announcer.channelRemoved(channel, Reason.LEFT, userId, List.of(userId));
    announcer.channelChanged(channel);
  }

  private static ApiException notFound() {
    return new ApiException(HttpStatus.NOT_FOUND, "NOT_FOUND");
  }
}
