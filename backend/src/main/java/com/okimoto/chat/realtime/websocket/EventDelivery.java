package com.okimoto.chat.realtime.websocket;

import com.okimoto.chat.realtime.redis.Envelope;
import com.okimoto.chat.realtime.repository.AudienceRepository;
import java.util.Collection;
import java.util.HashSet;
import java.util.Set;
import java.util.function.Consumer;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.messaging.Message;
import org.springframework.messaging.MessageHeaders;
import org.springframework.messaging.simp.SimpMessagingTemplate;
import org.springframework.messaging.simp.user.SimpUser;
import org.springframework.messaging.simp.user.SimpUserRegistry;
import org.springframework.messaging.support.MessageBuilder;
import org.springframework.util.MimeTypeUtils;
import tools.jackson.databind.json.JsonMapper;

/**
 * Redis から受け取った知らせを、このサーバーにつながっている宛先の人の受け口（{@code /user/queue/events}）へ送る（docs/api.md 4.3）。
 *
 * <ul>
 *   <li>宛先が会話・ワークスペースなら、このサーバーにつながっている人を候補にし、配る直前に DB で今見られる人を確かめる（docs/redis.md
 *       7章）。キックや非公開への切替が、次の知らせから必ず効く
 *   <li>宛先が人の ID なら、このサーバーにつながっている人だけに送る。知らせは全部のサーバーに届くので、つながっていない人の分まで送る処理を進めると、台数を増やしても CPU
 *       の負担が減らない
 *   <li>宛先を調べられない（DB の障害）ときは、その知らせは配らずに記録を残す
 *   <li>本人宛てに送るので、同じ人が複数のタブを開いていれば、すべてに届く
 *   <li>JSON への変換は、知らせ1件につき1回だけ行い、同じ中身を全員に送る（人数分くり返すと、大勢の会話で CPU を使うため）
 * </ul>
 */
public class EventDelivery implements Consumer<Envelope> {

  private static final Logger log = LoggerFactory.getLogger(EventDelivery.class);

  private final ObjectProvider<SimpMessagingTemplate> messaging;
  private final ObjectProvider<SimpUserRegistry> users;
  private final AudienceRepository audience;
  private final JsonMapper json;

  /** 送る部品は、最初に配るときに受け取る。STOMP の部品を、STOMP の設定とは別の順番で作らせないため（{@link ReadyNotifier} と同じ） */
  public EventDelivery(
      ObjectProvider<SimpMessagingTemplate> messaging,
      ObjectProvider<SimpUserRegistry> users,
      AudienceRepository audience,
      JsonMapper json) {
    this.messaging = messaging;
    this.users = users;
    this.audience = audience;
    this.json = json;
  }

  @Override
  public void accept(Envelope envelope) {
    Collection<Long> recipients;
    try {
      recipients = recipients(envelope);
    } catch (RuntimeException e) {
      // 配らない。届かなかった分は、画面の取りこぼしの確認で補う（F-40）
      log.warn(
          "知らせの宛先を調べられなかったので配らない（type={}、会話={}、ワークスペース={}）",
          envelope.type(),
          envelope.conversationId(),
          envelope.workspaceId(),
          e);
      return;
    }
    if (recipients.isEmpty()) {
      return;
    }
    byte[] event = json.writeValueAsBytes(new Event(envelope.type(), envelope.data()));
    var messaging = this.messaging.getObject();
    for (long userId : recipients) {
      messaging.convertAndSendToUser(
          String.valueOf(userId), "/queue/events", event, message -> marked(message, envelope));
    }
  }

  /** 中身が JSON であることと、書き終えたときに時間を測れるように、出した時刻を付ける（{@link RealtimeStats}） */
  private static Message<?> marked(Message<?> message, Envelope envelope) {
    var marked =
        MessageBuilder.fromMessage(message)
            .setHeader(MessageHeaders.CONTENT_TYPE, MimeTypeUtils.APPLICATION_JSON);
    if (envelope.publishedAt() != null) {
      marked.setHeader(RealtimeStats.PUBLISHED_AT, envelope.publishedAt());
    }
    return marked.build();
  }

  private Collection<Long> recipients(Envelope envelope) {
    Long conversationId = envelope.conversationId();
    Long workspaceId = envelope.workspaceId();
    if (conversationId == null && workspaceId == null) {
      var users = this.users.getObject();
      return envelope.userIds().stream()
          .filter(id -> users.getUser(String.valueOf(id)) != null)
          .toList();
    }
    Set<Long> connected = connectedUserIds();
    if (connected.isEmpty()) {
      return connected;
    }
    return conversationId != null
        ? audience.viewers(conversationId, connected)
        : audience.members(workspaceId, connected);
  }

  /** このサーバーにつながっている人（本人の名前は、人の ID）。数字でない名前は読み飛ばす（ほかの人の分まで配れなくならないように） */
  private Set<Long> connectedUserIds() {
    Set<Long> ids = new HashSet<>();
    for (SimpUser user : users.getObject().getUsers()) {
      try {
        ids.add(Long.valueOf(user.getName()));
      } catch (NumberFormatException e) {
        log.warn("人の ID でない名前の接続を、宛先の候補から除いた（{}）", user.getName());
      }
    }
    return ids;
  }
}
