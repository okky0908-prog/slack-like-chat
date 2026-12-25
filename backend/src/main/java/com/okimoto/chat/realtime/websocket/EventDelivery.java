package com.okimoto.chat.realtime.websocket;

import com.okimoto.chat.realtime.redis.Envelope;
import com.okimoto.chat.realtime.repository.AudienceRepository;
import java.util.Collection;
import java.util.List;
import java.util.function.Consumer;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.messaging.simp.SimpMessagingTemplate;
import org.springframework.messaging.simp.user.SimpUser;
import org.springframework.messaging.simp.user.SimpUserRegistry;

/**
 * Redis から受け取った知らせを、このサーバーにつながっている宛先の人の受け口（{@code /user/queue/events}）へ送る（docs/api.md 4.3）。
 *
 * <ul>
 *   <li>宛先が会話・ワークスペースなら、このサーバーにつながっている人を候補にし、配る直前に DB で今見られる人を確かめる（docs/redis.md
 *       7章）。キックや非公開への切替が、次の知らせから必ず効く
 *   <li>本人宛てに送るので、同じ人が複数のタブを開いていれば、すべてに届く。このサーバーにつながっていない人の分は、簡易ブローカーが捨てる（ほかのサーバーが配る）
 * </ul>
 */
public class EventDelivery implements Consumer<Envelope> {

  private final ObjectProvider<SimpMessagingTemplate> messaging;
  private final ObjectProvider<SimpUserRegistry> users;
  private final AudienceRepository audience;

  /** 送る部品は、最初に配るときに受け取る。STOMP の部品を、STOMP の設定とは別の順番で作らせないため（{@link ReadyNotifier} と同じ） */
  public EventDelivery(
      ObjectProvider<SimpMessagingTemplate> messaging,
      ObjectProvider<SimpUserRegistry> users,
      AudienceRepository audience) {
    this.messaging = messaging;
    this.users = users;
    this.audience = audience;
  }

  @Override
  public void accept(Envelope envelope) {
    Collection<Long> recipients = recipients(envelope);
    if (recipients.isEmpty()) {
      return;
    }
    var event = new Event(envelope.type(), envelope.data());
    var messaging = this.messaging.getObject();
    for (long userId : recipients) {
      messaging.convertAndSendToUser(String.valueOf(userId), "/queue/events", event);
    }
  }

  private Collection<Long> recipients(Envelope envelope) {
    Long conversationId = envelope.conversationId();
    Long workspaceId = envelope.workspaceId();
    if (conversationId == null && workspaceId == null) {
      return envelope.userIds();
    }
    List<Long> connected = connectedUserIds();
    if (connected.isEmpty()) {
      return connected;
    }
    return conversationId != null
        ? audience.viewers(conversationId, connected)
        : audience.members(workspaceId, connected);
  }

  /** このサーバーにつながっている人（本人の名前は、人の ID） */
  private List<Long> connectedUserIds() {
    return users.getObject().getUsers().stream().map(SimpUser::getName).map(Long::valueOf).toList();
  }
}
