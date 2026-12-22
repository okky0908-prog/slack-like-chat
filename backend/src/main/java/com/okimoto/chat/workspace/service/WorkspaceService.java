package com.okimoto.chat.workspace.service;

import com.okimoto.chat.common.calc.FieldError;
import com.okimoto.chat.common.service.ApiException;
import com.okimoto.chat.workspace.calc.WorkspaceRules;
import com.okimoto.chat.workspace.calc.WorkspaceSummary;
import com.okimoto.chat.workspace.repository.WorkspaceRepository;
import java.util.List;
import org.jspecify.annotations.Nullable;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

/** ワークスペースの作成と一覧（docs/api.md 2.2） */
@Service
public class WorkspaceService {

  private final WorkspaceRepository workspaces;

  public WorkspaceService(WorkspaceRepository workspaces) {
    this.workspaces = workspaces;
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
}
