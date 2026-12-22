package com.okimoto.chat.workspace.calc;

/**
 * 参加しているワークスペース（docs/api.md 2.2 の一覧と作成の応答）
 *
 * @param role {@code owner} か {@code member}
 * @param generalChannelId {@code #general} の会話の ID。開いたことのないワークスペースでは、ここを開く
 */
public record WorkspaceSummary(long id, String name, String role, long generalChannelId) {}
