package com.okimoto.chat.workspace.calc;

import com.okimoto.chat.profile.calc.Profile;

/**
 * ワークスペースのメンバーの1人（docs/api.md 2.2 メンバー一覧）
 *
 * @param owner オーナーか
 */
public record Member(Profile profile, boolean owner) {}
