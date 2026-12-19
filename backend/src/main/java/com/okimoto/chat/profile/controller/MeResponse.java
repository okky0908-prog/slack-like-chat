package com.okimoto.chat.profile.controller;

import com.okimoto.chat.profile.calc.Profile;

/** 自分の情報（docs/api.md 2.1）。アバターは段階1 の5本目で足す */
public record MeResponse(long id, String username, String displayName, String statusText) {

  public static MeResponse of(Profile profile) {
    return new MeResponse(
        profile.id(), profile.username(), profile.displayName(), profile.statusText());
  }
}
