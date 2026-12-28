package com.okimoto.chat.auth;

import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;

import com.okimoto.chat.support.TestcontainersConfiguration;
import java.time.Duration;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CopyOnWriteArrayList;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.context.event.EventListener;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.session.FindByIndexNameSessionRepository;
import org.springframework.session.Session;
import org.springframework.session.events.SessionExpiredEvent;
import org.springframework.test.context.ActiveProfiles;

/**
 * ログインの状態を Valkey に置く土台（docs/redis.md 3章・8章）。ログインの API は段階1 で作るので、ここでは Spring Session の倉庫を直接使って確かめる
 */
@Import({TestcontainersConfiguration.class, SessionStoreTest.ExpiredEvents.class})
@SpringBootTest
@ActiveProfiles("test")
class SessionStoreTest {

  @Autowired private FindByIndexNameSessionRepository<? extends Session> sessions;
  @Autowired private StringRedisTemplate redis;
  @Autowired private ExpiredEvents expiredEvents;

  @Test
  void 保存すると_chat_session_のキーに_JSONで入り_期限は最後に使ってから14日() {
    Session session = save(principal(), 42L);

    String key = "chat:session:sessions:" + session.getId();
    assertThat(redis.hasKey(key)).isTrue();
    // 値は JSON（デプロイ中に新旧の版が混ざっても読めるように。Java の直列化の形にしない）
    assertThat(redis.opsForHash().get(key, "sessionAttr:userId")).isEqualTo("42");
    Session loaded = sessions.findById(session.getId());
    assertThat(loaded.getMaxInactiveInterval()).isEqualTo(Duration.ofDays(14));
    // 型の情報を付けないので、小さな数は Integer で戻る（読む側は Number で受ける。SessionConfig）
    assertThat(loaded.<Object>getAttribute("userId")).isEqualTo(42);
  }

  @Test
  void 人ごとに_その人のログインをすべて探せる() {
    // パスワードの変更・退会で、その人のほかのログインを消すため（docs/redis.md 3章）
    String alice = principal();
    Session first = save(alice, 1L);
    Session second = save(alice, 1L);
    save(principal(), 2L);

    assertThat(sessions.findByPrincipalName(alice)).containsOnlyKeys(first.getId(), second.getId());
  }

  @Test
  void 期限が切れると_期限切れの知らせを受けて_人ごとの索引からも消える() {
    // notify-keyspace-events（Egx）が届かないと、索引に切れたログインが残り続ける
    String alice = principal();
    Session session = save(alice, 1L, Duration.ofSeconds(1));

    await()
        .atMost(Duration.ofSeconds(10))
        .untilAsserted(() -> {
          // 期限の過ぎたキーは、触れるとその場で消えて通知が出る。待つだけだと、ほかのテストのキーが多いときに10秒を超える（StompEndpointTest と同じ）
          redis.hasKey("chat:session:sessions:expires:" + session.getId());
          assertThat(expiredEvents.ids).contains(session.getId());
          assertThat(sessions.findByPrincipalName(alice)).isEmpty();
        });
  }

  private static String principal() {
    return "user-" + UUID.randomUUID();
  }

  private Session save(String principal, long userId) {
    return save(principal, userId, null);
  }

  @SuppressWarnings("unchecked")
  private Session save(String principal, long userId, Duration maxInactive) {
    var repository = (FindByIndexNameSessionRepository<Session>) sessions;
    Session session = repository.createSession();
    session.setAttribute(FindByIndexNameSessionRepository.PRINCIPAL_NAME_INDEX_NAME, principal);
    session.setAttribute("userId", userId);
    if (maxInactive != null) {
      session.setMaxInactiveInterval(maxInactive);
    }
    repository.save(session);
    return session;
  }

  /** 期限切れの知らせ（Spring Session が、Valkey の期限切れの通知を受けて出す）を記録する。@Import で部品として登録する */
  static class ExpiredEvents {
    final List<String> ids = new CopyOnWriteArrayList<>();

    @EventListener
    void onExpired(SessionExpiredEvent event) {
      ids.add(event.getSessionId());
    }
  }
}
