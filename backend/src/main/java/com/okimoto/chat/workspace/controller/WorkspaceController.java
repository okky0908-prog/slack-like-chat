package com.okimoto.chat.workspace.controller;

import com.okimoto.chat.workspace.calc.WorkspaceSummary;
import com.okimoto.chat.workspace.service.WorkspaceService;
import java.util.List;
import org.jspecify.annotations.Nullable;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/** ワークスペースの作成・一覧・名前の変更・削除・譲渡（docs/api.md 2.2） */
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

  /** 名前を変える */
  @PatchMapping("/api/workspaces/{workspaceId}")
  WorkspaceSummary rename(
      @PathVariable long workspaceId,
      @RequestBody WorkspaceName body,
      Authentication authentication) {
    return workspaces.rename(workspaceId, userId(authentication), body.name());
  }

  /** 削除する。確認のため、今の名前を送ってもらう */
  @PostMapping("/api/workspaces/{workspaceId}/deletion")
  @ResponseStatus(HttpStatus.NO_CONTENT)
  void delete(
      @PathVariable long workspaceId,
      @RequestBody WorkspaceName body,
      Authentication authentication) {
    workspaces.delete(workspaceId, userId(authentication), body.name());
  }

  /** 譲渡する */
  @PutMapping("/api/workspaces/{workspaceId}/owner")
  @ResponseStatus(HttpStatus.NO_CONTENT)
  void transfer(
      @PathVariable long workspaceId, @RequestBody NewOwner body, Authentication authentication) {
    workspaces.transfer(workspaceId, userId(authentication), body.userId());
  }

  private static long userId(Authentication authentication) {
    return Long.parseLong(authentication.getName());
  }

  record NewWorkspace(@Nullable String name) {}

  record WorkspaceName(@Nullable String name) {}

  record NewOwner(@Nullable Long userId) {}
}
