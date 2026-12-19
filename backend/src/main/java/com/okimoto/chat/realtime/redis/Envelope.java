package com.okimoto.chat.realtime.redis;

import java.util.List;
import java.util.Map;

/**
 * サーバーのあいだで {@code chat:events} に流す知らせ（docs/redis.md 7章）。受け取ったサーバーは、自分につながっている宛先の人にだけ配る。
 *
 * <p>段階0 では、宛先を人の ID で指定する形だけを持つ。会話の参加者に配る形（会話の ID を入れ、受け取ったサーバーが DB で今の参加者を確かめる）は、段階2 の配信の PR で足す
 *
 * @param userIds 届ける人の ID
 * @param type 画面へ送る知らせの種類（docs/api.md 4.3）
 * @param data 画面へ送る中身
 */
public record Envelope(List<Long> userIds, String type, Map<String, Object> data) {}
