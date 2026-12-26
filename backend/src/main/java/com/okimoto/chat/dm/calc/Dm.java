package com.okimoto.chat.dm.calc;

/**
 * 開いた DM（docs/api.md 2.3）
 *
 * @param partnerLeft 相手がワークスペースにいない（キック・退出・退会）。過去の投稿は読めるが、新しく投稿できない（AC-F31-4）
 */
public record Dm(long conversationId, long workspaceId, long partnerId, boolean partnerLeft) {}
