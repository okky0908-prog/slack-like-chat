package com.okimoto.chat.workspace.calc;

/** オーナーのワークスペース。退会の前の確認に出す（docs/api.md 2.1、AC-F04-4） */
public record OwnedWorkspace(long id, String name) {}
