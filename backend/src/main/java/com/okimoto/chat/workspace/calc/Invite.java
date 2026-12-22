package com.okimoto.chat.workspace.calc;

import java.time.Instant;

/** 招待リンク（docs/api.md 2.2）。オーナーだけに見せる */
public record Invite(String token, Instant expiresAt) {}
