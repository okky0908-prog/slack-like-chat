package com.okimoto.chat.realtime.websocket;

import java.util.Map;

/**
 * 画面へ送る知らせの形（docs/api.md 4.1）。{@code /user/queue/events} に JSON で届く
 *
 * @param type 知らせの種類（docs/api.md 4.3）
 * @param data 中身
 */
public record Event(String type, Map<String, Object> data) {}
