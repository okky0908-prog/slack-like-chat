package com.okimoto.chat.workspace.calc;

import org.jspecify.annotations.Nullable;

/**
 * 招待リンクを開いた人に見せるもの（docs/api.md 2.2）
 *
 * @param joined 参加済みか。ログインしていなければ null
 */
public record InvitePreview(
    long workspaceId, String name, long memberCount, @Nullable Boolean joined) {}
