package com.okimoto.chat.post.calc;

/** 投稿の中で、メンションとして出す相手（docs/api.md 3.1）。画面は、本文の {@code @username} をこの人の表示名に替える */
public record Mention(long userId, String username) {}
