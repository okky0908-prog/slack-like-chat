package com.okimoto.chat.dm.calc;

import java.time.Instant;

/**
 * サイドバーの DM の1件（docs/api.md 3.2）
 *
 * @param unreadCount 本体の未読の数（100まで）
 * @param lastPostAt 本体の最後の投稿の日時。並べ替えに使う
 * @param lastSeq 会話の今の変更番号。取りこぼしの確認（docs/api.md 5.2）に使う
 */
public record SidebarDm(
    long conversationId, long partnerId, int unreadCount, Instant lastPostAt, long lastSeq) {}
