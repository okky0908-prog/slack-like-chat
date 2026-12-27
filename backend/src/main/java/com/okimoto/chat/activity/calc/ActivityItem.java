package com.okimoto.chat.activity.calc;

import com.okimoto.chat.post.calc.Post;

/**
 * 「メンションと返信」の1件（docs/api.md 2.6）
 *
 * @param kind {@code mention} か {@code reply}
 */
public record ActivityItem(String kind, boolean isUnread, Post post) {}
