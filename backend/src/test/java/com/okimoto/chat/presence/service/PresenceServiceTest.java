package com.okimoto.chat.presence.service;

import static org.mockito.ArgumentMatchers.anyCollection;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.okimoto.chat.presence.redis.OnlineUsers;
import com.okimoto.chat.realtime.redis.EventPublisher;
import com.okimoto.chat.realtime.repository.ChangeRepository;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.junit.jupiter.api.Test;
import org.springframework.dao.DataAccessResourceFailureException;

/** 知らせる相手を読めないとき（docs/redis.md 5章）。記録はもう変わっていて、次の回には知らせないので、ほかの人の分を巻き込まない */
class PresenceServiceTest {

  private final OnlineUsers online = mock(OnlineUsers.class);
  private final ChangeRepository people = mock(ChangeRepository.class);
  private final EventPublisher events = mock(EventPublisher.class);
  private final PresenceService service = new PresenceService(online, people, events);
  private final Set<Long> changed = new LinkedHashSet<>(List.of(1L, 2L));

  private void firstFails() {
    when(people.peers(1)).thenThrow(new DataAccessResourceFailureException("つながらない"));
    when(people.peers(2)).thenReturn(List.of(2L, 3L));
  }

  @Test
  void 一人の知らせに失敗しても_ほかの人がオンラインになったことは知らせる() {
    firstFails();
    when(online.extend(anyCollection())).thenReturn(changed);

    service.seen(List.of(1L, 2L));

    verify(events)
        .publish(List.of(2L, 3L), "presence.changed", Map.of("userId", 2L, "online", true));
  }

  @Test
  void 一人の知らせに失敗しても_ほかの人がオフラインになったことは知らせる() {
    firstFails();
    when(online.sweep()).thenReturn(changed);

    service.sweep();

    verify(events)
        .publish(List.of(2L, 3L), "presence.changed", Map.of("userId", 2L, "online", false));
  }
}
