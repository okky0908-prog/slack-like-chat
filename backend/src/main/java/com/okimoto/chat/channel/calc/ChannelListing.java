package com.okimoto.chat.channel.calc;

/**
 * チャンネル一覧の1件（docs/api.md 2.3 の GET /api/workspaces/{w}/channels）
 *
 * @param conversationId 会話の ID
 * @param memberCount 参加者の数
 * @param joined 見る人が参加しているか
 */
public record ChannelListing(
    long conversationId,
    String name,
    String description,
    boolean isPrivate,
    boolean isGeneral,
    long memberCount,
    boolean joined) {}
