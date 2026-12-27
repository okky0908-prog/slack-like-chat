package com.okimoto.chat.workspace.service;

import com.okimoto.chat.common.calc.FieldError;
import com.okimoto.chat.common.service.ApiException;
import com.okimoto.chat.realtime.service.Announcer;
import com.okimoto.chat.realtime.service.Announcer.Reason;
import com.okimoto.chat.workspace.calc.Membership;
import com.okimoto.chat.workspace.calc.WorkspaceRules;
import com.okimoto.chat.workspace.calc.WorkspaceSummary;
import com.okimoto.chat.workspace.repository.WorkspaceRepository;
import com.okimoto.chat.workspace.repository.WorkspaceRepository.Deletion;
import com.okimoto.chat.workspace.repository.WorkspaceRepository.Renamed;
import com.okimoto.chat.workspace.repository.WorkspaceRepository.Transfer;
import java.util.List;
import java.util.Objects;
import org.jspecify.annotations.Nullable;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

/**
 * ワークスペースの作成・一覧・名前の変更・削除・譲渡（docs/api.md 2.2、docs/features.md F-10・F-13・F-16）
 *
 * <p>オーナーの操作は、メンバーでない人に 404、メンバーだがオーナーでない人に 403 を返す（AC-F16-6）。結果の分け方は switch でなく if で書く （switch
 * は、すべての値を書いても「どれにも当たらない」分岐が残って数えられるため）
 */
@Service
public class WorkspaceService {

  private final WorkspaceRepository workspaces;
  private final Announcer announcer;

  public WorkspaceService(WorkspaceRepository workspaces, Announcer announcer) {
    this.workspaces = workspaces;
    this.announcer = announcer;
  }

  /**
   * 作る。作った人がオーナーになり、{@code #general} に入る
   *
   * @throws ApiException 名前が決まりの外（400）。作る人が退会した（401）
   */
  public WorkspaceSummary create(long userId, @Nullable String name) {
    List<FieldError> errors = WorkspaceRules.nameErrors(name);
    if (!errors.isEmpty()) {
      throw ApiException.validation(errors);
    }
    return workspaces
        .create(userId, WorkspaceRules.normalizeName(name))
        .orElseThrow(() -> new ApiException(HttpStatus.UNAUTHORIZED, "UNAUTHENTICATED"));
  }

  public List<WorkspaceSummary> list(long userId) {
    return workspaces.listFor(userId);
  }

  /**
   * 名前を変える（オーナーだけ）
   *
   * @throws ApiException 名前が決まりの外（400）。メンバーでない（404）。オーナーでない（403）
   */
  public WorkspaceSummary rename(long workspaceId, long userId, @Nullable String name) {
    List<FieldError> errors = WorkspaceRules.nameErrors(name);
    if (!errors.isEmpty()) {
      throw ApiException.validation(errors);
    }
    Renamed renamed =
        workspaces.rename(
            workspaceId, userId, WorkspaceRules.normalizeName(Objects.requireNonNull(name)));
    requireOwner(renamed.membership());
    announcer.workspaceChanged(workspaceId);
    return Objects.requireNonNull(renamed.workspace());
  }

  /**
   * 削除する（オーナーだけ）。確認のため、今の名前を入れてもらう
   *
   * @throws ApiException 名前が入っていない・合わない（400）。メンバーでない（404）。オーナーでない（403）
   */
  public void delete(long workspaceId, long userId, @Nullable String name) {
    List<FieldError> errors = WorkspaceRules.deletionNameErrors(name);
    if (!errors.isEmpty()) {
      throw ApiException.validation(errors);
    }
    String current = announcer.before().workspaceName(workspaceId);
    List<Long> members = announcer.before().members(workspaceId);
    Deletion result = workspaces.delete(workspaceId, userId, Objects.requireNonNull(name));
    if (result == Deletion.CALLER_NOT_MEMBER) {
      throw notFound();
    }
    if (result == Deletion.CALLER_NOT_OWNER) {
      throw forbidden();
    }
    if (result == Deletion.MISMATCH) {
      throw ApiException.validation(List.of(new FieldError("name", "MISMATCH")));
    }
    announcer.workspaceRemoved(workspaceId, current, Reason.DELETED, userId, members);
  }

  /**
   * 譲渡する（オーナーだけ）
   *
   * @throws ApiException 相手が送られない（400）。メンバーでない・相手がメンバーでない（404）。オーナーでない（403）
   */
  public void transfer(long workspaceId, long userId, @Nullable Long targetId) {
    if (targetId == null) {
      throw ApiException.validation(List.of(new FieldError("userId", "REQUIRED")));
    }
    Transfer result = workspaces.transfer(workspaceId, userId, targetId);
    if (result == Transfer.CALLER_NOT_MEMBER || result == Transfer.TARGET_NOT_MEMBER) {
      throw notFound();
    }
    if (result == Transfer.CALLER_NOT_OWNER) {
      throw forbidden();
    }
    announcer.workspaceChanged(workspaceId);
  }

  private static void requireOwner(Membership membership) {
    if (membership == Membership.NONE) {
      throw notFound();
    }
    if (membership == Membership.MEMBER) {
      throw forbidden();
    }
  }

  private static ApiException notFound() {
    return new ApiException(HttpStatus.NOT_FOUND, "NOT_FOUND");
  }

  private static ApiException forbidden() {
    return new ApiException(HttpStatus.FORBIDDEN, "FORBIDDEN");
  }
}
