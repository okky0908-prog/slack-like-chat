package com.okimoto.chat.realtime.websocket;

import static org.assertj.core.api.Assertions.assertThatCode;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyCollection;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.okimoto.chat.realtime.redis.Envelope;
import com.okimoto.chat.realtime.repository.AudienceRepository;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.messaging.core.MessagePostProcessor;
import org.springframework.messaging.simp.SimpMessagingTemplate;
import org.springframework.messaging.simp.user.SimpUser;
import org.springframework.messaging.simp.user.SimpUserRegistry;

/** 会話・ワークスペース宛ての知らせを配る（docs/redis.md 7章）。DB と STOMP は偽物にする */
class EventDeliveryTest {

  private final SimpMessagingTemplate messaging = mock(SimpMessagingTemplate.class);
  private final SimpUserRegistry users = mock(SimpUserRegistry.class);
  private final AudienceRepository audience = mock(AudienceRepository.class);

  private EventDelivery delivery() {
    return new EventDelivery(provider(messaging), provider(users), audience);
  }

  @SuppressWarnings("unchecked")
  private static <T> ObjectProvider<T> provider(T object) {
    ObjectProvider<T> provider = mock(ObjectProvider.class);
    when(provider.getObject()).thenReturn(object);
    return provider;
  }

  private void connected(String... names) {
    Set<SimpUser> connected =
        List.of(names).stream()
            .map(name -> {
              SimpUser user = mock(SimpUser.class);
              when(user.getName()).thenReturn(name);
              return user;
            })
            .collect(Collectors.toSet());
    when(users.getUsers()).thenReturn(connected);
  }

  @Test
  void 人の名前が数字でない接続があっても_それを除いて_ほかの人には配る() {
    connected("1", "not-a-number", "2");
    when(audience.viewers(eq(10L), anyCollection())).thenReturn(Set.of(1L));

    delivery().accept(Envelope.toConversation(10, "test.hello", Map.of()));

    verify(audience).viewers(eq(10L), eq(Set.of(1L, 2L)));
    verify(messaging)
        .convertAndSendToUser(
            eq("1"), eq("/queue/events"), any(Event.class), any(MessagePostProcessor.class));
  }

  @Test
  void 宛先をDBで調べられなければ_その知らせは配らずに記録を残し_例外を投げない() {
    connected("1");
    when(audience.members(anyLong(), anyCollection()))
        .thenThrow(new DataAccessResourceFailureException("DB が止まっている"));

    assertThatCode(() -> delivery().accept(Envelope.toWorkspace(7, "test.lost", Map.of())))
        .doesNotThrowAnyException();
    verify(messaging, never())
        .convertAndSendToUser(
            anyString(), anyString(), any(Object.class), any(MessagePostProcessor.class));
  }
}
