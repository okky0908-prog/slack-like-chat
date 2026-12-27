package com.okimoto.chat.channel.calc;

/**
 * サイドバーの、参加しているチャンネルの1件（docs/api.md 3.2）
 *
 * @param hasUnread 本体に未読があるか
 * @param mentionCount 本体での、自分への未読のメンションの数（100まで）
 * @param lastSeq 会話の今の変更番号。取りこぼしの確認（docs/api.md 5.2）に使う
 */
public record SidebarChannel(
    long conversationId,
    String name,
    boolean isPrivate,
    boolean isGeneral,
    boolean isMuted,
    boolean hasUnread,
    int mentionCount,
    long lastSeq) {}
