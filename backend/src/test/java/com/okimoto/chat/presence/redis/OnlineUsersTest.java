package com.okimoto.chat.presence.redis;

import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;

import com.okimoto.chat.support.TestcontainersConfiguration;
import com.okimoto.chat.support.TwoServers;
import java.time.Duration;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.test.context.ActiveProfiles;

/** オンライン状態の記録（docs/redis.md 5章）。30秒を待てないので、短い期限を渡して部品を作る */
@Import(TestcontainersConfiguration.class)
@SpringBootTest
@ActiveProfiles("test")
class OnlineUsersTest {

  @Autowired private StringRedisTemplate redis;

  @Test
  void AC_F60_2_AC_F60_3_新しく入った人だけを返し_期限が過ぎた人は_片づけた1回だけに返る() {
    var online = new OnlineUsers(redis, Duration.ofMillis(200));
    long a = TwoServers.newUserId();
    long b = TwoServers.newUserId();

    assertThat(online.extend(List.of(a))).containsExactly(a);
    assertThat(online.extend(Set.of(a, b))).containsExactly(b);
    assertThat(online.among(List.of(a, b, TwoServers.newUserId()))).containsExactlyInAnyOrder(a, b);

    Set<Long> gone = new HashSet<>();
    await().until(() -> gone.addAll(online.sweep()) && gone.containsAll(Set.of(a, b)));
    assertThat(online.sweep()).doesNotContain(a, b);
    assertThat(online.among(List.of(a, b))).isEmpty();
  }

  @Test
  void 期限の前なら片づけず_だれもいなくてもよい() {
    var online = new OnlineUsers(redis, Duration.ofSeconds(30));
    long a = TwoServers.newUserId();
    online.extend(List.of(a));

    assertThat(online.sweep()).doesNotContain(a);
    assertThat(online.extend(List.of())).isEmpty();
    assertThat(online.among(List.of())).isEmpty();
  }
}
