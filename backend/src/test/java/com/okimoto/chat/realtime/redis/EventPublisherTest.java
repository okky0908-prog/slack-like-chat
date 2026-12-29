package com.okimoto.chat.realtime.redis;

import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;

import java.time.Clock;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.data.redis.RedisConnectionFailureException;
import org.springframework.data.redis.core.StringRedisTemplate;
import tools.jackson.databind.json.JsonMapper;

/** 知らせを出せなくても、操作は成功にする（docs/redis.md 7章、docs/test-plan.md 4.2「確定後に知らせる」） */
class EventPublisherTest {

  @Test
  void Redisが使えなくて知らせを出せなくても_例外を投げない() {
    StringRedisTemplate redis = mock(StringRedisTemplate.class);
    doThrow(new RedisConnectionFailureException("Redis が止まっている"))
        .when(redis)
        .convertAndSend(anyString(), anyString());
    var publisher = new EventPublisher(redis, JsonMapper.builder().build(), Clock.systemUTC());

    assertThatCode(
            () -> {
              publisher.publish(List.of(1L), "test.lost", Map.of());
              publisher.publishToConversation(1, "test.lost", Map.of());
              publisher.publishToWorkspace(1, "test.lost", Map.of());
            })
        .doesNotThrowAnyException();
    // 見張り（ChannelWatchdog）は、出せたかどうかを知る必要がある
    assertThatThrownBy(() -> publisher.send(new Envelope(List.of(), "server.ping", Map.of())))
        .isInstanceOf(RedisConnectionFailureException.class);
  }
}
