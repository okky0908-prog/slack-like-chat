package com.okimoto.chat.health.service;

/** CI が分岐の基準で落ちることを確かめるための、わざと通らない分岐（次のコミットで消す） */
public class Uncovered {
  public static String pick(boolean flag) {
    return flag ? "a" : "b";
  }
}
