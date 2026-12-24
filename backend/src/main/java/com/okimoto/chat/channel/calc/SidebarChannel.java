package com.okimoto.chat.channel.calc;

/**
 * サイドバーの、参加しているチャンネルの1件（docs/api.md 3.2）。未読の有無とメンションの数は、未読を作る段階4 で足す
 *
 * @param lastSeq 会話の今の変更番号。取りこぼしの確認（docs/api.md 5.2）に使う
 */
public record SidebarChannel(
    long conversationId,
    String name,
    boolean isPrivate,
    boolean isGeneral,
    boolean isMuted,
    long lastSeq) {}
