package com.okimoto.chat.realtime.redis;

import java.util.List;
import java.util.Map;
import org.jspecify.annotations.Nullable;

/**
 * サーバーのあいだで {@code chat:events} に流す知らせ（docs/redis.md 7章）。宛先は、次のどれか1つで指定する。
 *
 * <ul>
 *   <li>人の ID（{@code userIds}）：見られなくなった人への知らせなど、宛先が決まっているもの
 *   <li>会話（{@code conversationId}）：受け取ったサーバーが、配る直前に DB で、その会話を今見られる人（docs/database.md 4章）を確かめて配る
 *   <li>ワークスペース（{@code workspaceId}）：同じく、今のメンバーを確かめて配る
 * </ul>
 *
 * <p>会話・ワークスペースは ID だけを入れ、参加者の一覧は入れない。キックや非公開への切替が、次の知らせから必ず効くようにするため
 *
 * @param userIds 届ける人の ID（会話・ワークスペースで指定するときは空）
 * @param conversationId 届ける会話
 * @param workspaceId 届けるワークスペース
 * @param type 画面へ送る知らせの種類（docs/api.md 4.3）
 * @param data 画面へ送る中身
 * @param publishedAt 出した時刻（ミリ秒）。配信にかかった時間を測る（N-52）。デプロイの途中は、これを入れない古い版の知らせも届くので、ないことがある
 */
public record Envelope(
    List<Long> userIds,
    @Nullable Long conversationId,
    @Nullable Long workspaceId,
    String type,
    Map<String, Object> data,
    @Nullable Long publishedAt) {

  /** 人の ID で宛先を指定する */
  public Envelope(List<Long> userIds, String type, Map<String, Object> data) {
    this(userIds, null, null, type, data, null);
  }

  /** 会話を今見られる人に届ける */
  public static Envelope toConversation(long conversationId, String type, Map<String, ?> data) {
    return new Envelope(List.of(), conversationId, null, type, Map.copyOf(data), null);
  }

  /** ワークスペースの今のメンバーに届ける */
  public static Envelope toWorkspace(long workspaceId, String type, Map<String, ?> data) {
    return new Envelope(List.of(), null, workspaceId, type, Map.copyOf(data), null);
  }

  /** 出した時刻を入れる */
  Envelope publishedAt(long millis) {
    return new Envelope(userIds, conversationId, workspaceId, type, data, millis);
  }
}
