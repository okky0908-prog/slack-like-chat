package com.okimoto.chat.workspace.controller;

import com.okimoto.chat.workspace.calc.WorkspaceSummary;
import com.okimoto.chat.workspace.service.WorkspaceService;
import java.util.List;
import org.jspecify.annotations.Nullable;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/** ワークスペースの作成と一覧（docs/api.md 2.2） */
@RestController
public class WorkspaceController {

  private final WorkspaceService workspaces;

  public WorkspaceController(WorkspaceService workspaces) {
    this.workspaces = workspaces;
  }

  /** 参加しているワークスペース */
  @GetMapping("/api/workspaces")
  List<WorkspaceSummary> list(Authentication authentication) {
    return workspaces.list(userId(authentication));
  }

  /** 作る。{@code #general} も作る */
  @PostMapping("/api/workspaces")
  @ResponseStatus(HttpStatus.CREATED)
  WorkspaceSummary create(@RequestBody NewWorkspace body, Authentication authentication) {
    return workspaces.create(userId(authentication), body.name());
  }

  private static long userId(Authentication authentication) {
    return Long.parseLong(authentication.getName());
  }

  record NewWorkspace(@Nullable String name) {}
}
