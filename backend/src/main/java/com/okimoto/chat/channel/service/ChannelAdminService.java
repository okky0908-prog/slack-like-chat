package com.okimoto.chat.channel.service;

import com.okimoto.chat.channel.calc.ChannelListing;
import com.okimoto.chat.channel.calc.ChannelRules;
import com.okimoto.chat.channel.repository.ChannelAdminRepository;
import com.okimoto.chat.channel.repository.ChannelAdminRepository.Edit;
import com.okimoto.chat.channel.repository.ChannelAdminRepository.Outcome;
import com.okimoto.chat.channel.repository.ChannelAdminRepository.Roster;
import com.okimoto.chat.common.calc.FieldError;
import com.okimoto.chat.common.service.ApiException;
import com.okimoto.chat.profile.calc.Profile;
import com.okimoto.chat.profile.service.ProfileService;
import com.okimoto.chat.realtime.repository.ChangeRepository.ChannelInfo;
import com.okimoto.chat.realtime.service.Announcer;
import com.okimoto.chat.realtime.service.Announcer.Reason;
import com.okimoto.chat.workspace.calc.Member;
import com.okimoto.chat.workspace.calc.MemberRules;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import org.jspecify.annotations.Nullable;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

/**
 * チャンネルの編集・削除・公開の切替・招待・参加者の管理（docs/api.md 2.3、docs/features.md F-21・F-23〜F-27）
 *
 * <p>結果の分け方は switch でなく if で書く（switch は、すべての値を書いても「どれにも当たらない」分岐が残って数えられるため）
 */
@Service
public class ChannelAdminService {

  /** 一度に招待できる人数（docs/features.md F-23）。同じ人は1人と数える */
  public static final int INVITE_MAX = 100;

  private final ChannelAdminRepository channels;
  private final ProfileService profiles;
  private final Announcer announcer;

  public ChannelAdminService(
      ChannelAdminRepository channels, ProfileService profiles, Announcer announcer) {
    this.channels = channels;
    this.profiles = profiles;
    this.announcer = announcer;
  }

  /**
   * 名前・説明を変える（オーナー）。送った項目だけを変える
   *
   * @throws ApiException 決まりの外（400）。見えない（404）。オーナーでない（403）。{@code #general} の名前（409 {@code
   *     GENERAL_CHANNEL}）。同じ名前がある（409 {@code CHANNEL_NAME_TAKEN}）
   */
  public ChannelListing edit(
      long conversationId, long userId, @Nullable String name, @Nullable String description) {
    List<FieldError> errors = new ArrayList<>();
    if (name != null) {
      errors.addAll(ChannelRules.nameErrors(name));
    }
    errors.addAll(ChannelRules.descriptionErrors(description));
    if (!errors.isEmpty()) {
      throw ApiException.validation(errors);
    }
    ChannelInfo channel = announcer.before().channel(conversationId);
    Edit result =
        channels.edit(
            conversationId,
            userId,
            name == null ? null : ChannelRules.normalizeName(name),
            description == null ? null : ChannelRules.normalizeDescription(description));
    refuse(result.outcome());
    announcer.channelChanged(channel);
    return Objects.requireNonNull(result.channel());
  }

  /**
   * 削除する（オーナー）
   *
   * @throws ApiException 見えない（404）。オーナーでない（403）。{@code #general}（409）
   */
  public void delete(long conversationId, long userId) {
    ChannelInfo channel = announcer.before().channel(conversationId);
    List<Long> participants = announcer.before().participants(conversationId);
    refuse(channels.delete(conversationId, userId));
    announcer.channelRemoved(channel, Reason.DELETED, userId, participants);
    if (!Objects.requireNonNull(channel).isPrivate()) {
      announcer.channelsChanged(channel.workspaceId());
    }
  }

  /**
   * 公開・非公開を切り替える（参加しているオーナー）
   *
   * @throws ApiException 送られない（400）。見えない（404）。オーナーでない・参加していない（403）。{@code #general}（409）
   */
  public void changeVisibility(long conversationId, long userId, @Nullable Boolean isPrivate) {
    if (isPrivate == null) {
      throw ApiException.validation(List.of(new FieldError("isPrivate", "REQUIRED")));
    }
    ChannelInfo channel = announcer.before().channel(conversationId);
    refuse(channels.changeVisibility(conversationId, userId, isPrivate));
    announcer.channelChanged(channel);
    if (Objects.requireNonNull(channel).isPrivate()) {
      // 公開になったので、一覧に増える
      announcer.channelsChanged(channel.workspaceId());
    }
  }

  /**
   * 参加者の全員。ワークスペースのオーナーが先頭で、あとは表示名の順（メンバー一覧と同じ）
   *
   * @throws ApiException 見えない（404）。参加していないパブリック（403）
   */
  public List<Member> participants(long conversationId, long userId) {
    Roster roster = channels.participants(conversationId, userId);
    refuse(roster.outcome());
    Map<Long, Profile> found = profiles.profiles(roster.participantIds());
    List<Member> listed =
        roster.participantIds().stream()
            .map(found::get)
            .filter(Objects::nonNull)
            .map(profile -> new Member(profile, profile.id() == roster.ownerId()))
            .toList();
    return MemberRules.sorted(listed);
  }

  /**
   * プライベートに招待する（参加者）
   *
   * @throws ApiException だれも選ばれていない・{@link #INVITE_MAX} 人より多い（400）。見えない・メンバーでない人がいる（404）。パブリック（403）
   */
  public void invite(long conversationId, long userId, @Nullable List<Long> userIds) {
    if (userIds == null || userIds.isEmpty()) {
      throw ApiException.validation(List.of(new FieldError("userIds", "REQUIRED")));
    }
    Set<Long> invited = new LinkedHashSet<>(userIds);
    if (invited.size() > INVITE_MAX) {
      throw ApiException.validation(List.of(new FieldError("userIds", "TOO_MANY")));
    }
    ChannelInfo channel = announcer.before().channel(conversationId);
    refuse(channels.invite(conversationId, userId, invited));
    announcer.conversationAdded(
        Objects.requireNonNull(channel).workspaceId(), conversationId, invited);
    announcer.channelChanged(channel);
  }

  /**
   * 参加者を外す（参加しているオーナー）
   *
   * @throws ApiException 見えない・相手が参加していない（404）。オーナーでない・参加していない・自分（403）。{@code #general}（409）
   */
  public void remove(long conversationId, long userId, long targetId) {
    ChannelInfo channel = announcer.before().channel(conversationId);
    refuse(channels.remove(conversationId, userId, targetId));
    announcer.channelRemoved(channel, Reason.REMOVED, userId, List.of(targetId));
    announcer.channelChanged(channel);
  }

  private static void refuse(Outcome outcome) {
    if (outcome == Outcome.NOT_FOUND) {
      throw new ApiException(HttpStatus.NOT_FOUND, "NOT_FOUND");
    }
    if (outcome == Outcome.FORBIDDEN) {
      throw new ApiException(HttpStatus.FORBIDDEN, "FORBIDDEN");
    }
    if (outcome == Outcome.GENERAL) {
      throw new ApiException(HttpStatus.CONFLICT, "GENERAL_CHANNEL");
    }
    if (outcome == Outcome.NAME_TAKEN) {
      throw new ApiException(HttpStatus.CONFLICT, "CHANNEL_NAME_TAKEN");
    }
  }
}
