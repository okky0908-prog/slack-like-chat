package com.okimoto.chat.workspace.service;

import com.okimoto.chat.common.service.ApiException;
import com.okimoto.chat.profile.calc.Profile;
import com.okimoto.chat.profile.service.ProfileService;
import com.okimoto.chat.realtime.service.Announcer;
import com.okimoto.chat.realtime.service.Announcer.Reason;
import com.okimoto.chat.workspace.calc.Member;
import com.okimoto.chat.workspace.calc.MemberRules;
import com.okimoto.chat.workspace.repository.MemberRepository;
import com.okimoto.chat.workspace.repository.MemberRepository.Kick;
import com.okimoto.chat.workspace.repository.MemberRepository.Leaving;
import com.okimoto.chat.workspace.repository.MemberRepository.Roster;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

/**
 * メンバー一覧とキック（docs/api.md 2.2、docs/features.md F-14・F-15）
 *
 * <p>だれがメンバーかは毎回 DB で確かめ、プロフィールだけをキャッシュから読む（docs/redis.md 1章：権限はキャッシュしない）
 */
@Service
public class MemberService {

  private final MemberRepository members;
  private final ProfileService profiles;
  private final Announcer announcer;

  public MemberService(MemberRepository members, ProfileService profiles, Announcer announcer) {
    this.members = members;
    this.profiles = profiles;
    this.announcer = announcer;
  }

  /**
   * メンバーの全員。オーナーが先頭で、あとは表示名の順
   *
   * @throws ApiException 見る人がメンバーでない（404）
   */
  public List<Member> list(long workspaceId, long viewerId) {
    Roster roster = members.roster(workspaceId, viewerId).orElseThrow(MemberService::notFound);
    Map<Long, Profile> found = profiles.profiles(roster.memberIds());
    // 読んでいる間に退会した人は、プロフィールが見つからないことがあるので除く
    List<Member> listed =
        roster.memberIds().stream()
            .map(found::get)
            .filter(Objects::nonNull)
            .map(profile -> new Member(profile, profile.id() == roster.ownerId()))
            .toList();
    return MemberRules.sorted(listed);
  }

  /**
   * キックする（オーナーだけ）
   *
   * @throws ApiException キックする人か相手がメンバーでない（404）。オーナーでない・自分を外そうとした（403）
   */
  public void kick(long workspaceId, long callerId, long targetId) {
    // switch で書くと、すべての値を書いても「どれにも当たらない」分岐が残って数えられるので、if で書く
    String name = announcer.before().workspaceName(workspaceId);
    Kick result = members.kick(workspaceId, callerId, targetId);
    if (result == Kick.CALLER_NOT_MEMBER || result == Kick.TARGET_NOT_MEMBER) {
      throw notFound();
    }
    if (result == Kick.CALLER_NOT_OWNER || result == Kick.SELF) {
      throw new ApiException(HttpStatus.FORBIDDEN, "FORBIDDEN");
    }
    announcer.workspaceRemoved(workspaceId, name, Reason.KICKED, callerId, List.of(targetId));
    announcer.membersChanged(workspaceId);
  }

  /**
   * 退出する
   *
   * @throws ApiException メンバーでない（404）。オーナー（409 {@code OWNER_MUST_TRANSFER}。譲渡か削除を案内する）
   */
  public void leave(long workspaceId, long userId) {
    String name = announcer.before().workspaceName(workspaceId);
    Leaving result = members.leave(workspaceId, userId);
    if (result == Leaving.NOT_MEMBER) {
      throw notFound();
    }
    if (result == Leaving.OWNER) {
      throw new ApiException(HttpStatus.CONFLICT, "OWNER_MUST_TRANSFER");
    }
    announcer.workspaceRemoved(workspaceId, name, Reason.LEFT, userId, List.of(userId));
    announcer.membersChanged(workspaceId);
  }

  private static ApiException notFound() {
    return new ApiException(HttpStatus.NOT_FOUND, "NOT_FOUND");
  }
}
