package com.okimoto.chat.auth.controller;

import com.okimoto.chat.auth.repository.UserRepository.Me;

/** 自分の情報（docs/api.md 2.1）。アバターは段階1 の5本目で足す */
record MeResponse(long id, String username, String displayName, String statusText) {

  static MeResponse of(Me me) {
    return new MeResponse(me.id(), me.username(), me.displayName(), me.statusText());
  }
}
