package com.okimoto.chat.channel.calc;

/** 退会すると消える、自分だけが参加しているプライベートチャンネル（docs/api.md 2.1 の退会の前の確認） */
public record VanishingChannel(
    long conversationId, String name, long workspaceId, String workspaceName) {}
