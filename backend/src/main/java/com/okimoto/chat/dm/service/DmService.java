package com.okimoto.chat.dm.service;

import com.okimoto.chat.common.calc.FieldError;
import com.okimoto.chat.common.service.ApiException;
import com.okimoto.chat.dm.calc.Dm;
import com.okimoto.chat.dm.calc.SidebarDm;
import com.okimoto.chat.dm.repository.DmRepository;
import com.okimoto.chat.profile.calc.UserSummary;
import com.okimoto.chat.profile.service.ProfileService;
import java.util.Collection;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.jspecify.annotations.Nullable;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

/** DM を開く・読む（docs/api.md 2.3・3.2、docs/features.md F-31） */
@Service
public class DmService {

  private final DmRepository dms;
  private final ProfileService profiles;

  public DmService(DmRepository dms, ProfileService profiles) {
    this.dms = dms;
    this.profiles = profiles;
  }

  /** 開いた DM と、相手の表示 */
  public record Opened(Dm dm, Map<Long, UserSummary> users) {}

  /**
   * 相手との DM を開く。なければ作る。相手の一覧には、最初の投稿があるまで出さない
   *
   * @throws ApiException 相手を送っていない（400）。自分を選んだ（403）。自分か相手がメンバーでない（404）
   */
  public Opened open(long workspaceId, long userId, @Nullable Long partnerId) {
    if (partnerId == null) {
      throw ApiException.validation(List.of(new FieldError("userId", "REQUIRED")));
    }
    if (partnerId == userId) {
      throw new ApiException(HttpStatus.FORBIDDEN, "FORBIDDEN");
    }
    return opened(dms.open(workspaceId, userId, partnerId).orElseThrow(DmService::notFound));
  }

  /**
   * 1つの DM
   *
   * @throws ApiException DM がない・2人のほか（404）
   */
  public Opened find(long conversationId, long userId) {
    return opened(dms.find(conversationId, userId).orElseThrow(DmService::notFound));
  }

  private Opened opened(Dm dm) {
    return new Opened(dm, users(List.of(dm.partnerId())));
  }

  /** サイドバーの DM と、相手の表示 */
  public record SidebarDms(List<SidebarDm> dms, Map<Long, UserSummary> users) {}

  /** 投稿のある DM。最後の投稿が新しい順。メンバーかは、呼ぶ側で確かめておく */
  public SidebarDms sidebar(long workspaceId, long userId) {
    List<SidebarDm> found = dms.sidebar(workspaceId, userId);
    return new SidebarDms(found, users(found.stream().map(SidebarDm::partnerId).toList()));
  }

  private Map<Long, UserSummary> users(Collection<Long> ids) {
    Map<Long, UserSummary> users = new HashMap<>();
    profiles.profiles(ids).forEach((id, profile) -> users.put(id, UserSummary.of(profile)));
    return users;
  }

  private static ApiException notFound() {
    return new ApiException(HttpStatus.NOT_FOUND, "NOT_FOUND");
  }
}
