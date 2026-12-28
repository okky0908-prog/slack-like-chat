package com.okimoto.chat.profile.redis;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;

import com.okimoto.chat.profile.calc.Profile;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.data.redis.core.StringRedisTemplate;
import tools.jackson.databind.json.JsonMapper;

/** キャッシュを切ったとき（docs/test-plan.md 9.2 の、効果の測定で使う） */
class ProfileCacheTest {

  @Test
  void 切ると_読まず_書かない() {
    StringRedisTemplate redis = mock(StringRedisTemplate.class);
    var cache = new ProfileCache(redis, JsonMapper.builder().build(), false);
    var profile = new Profile(7, "alice", "アリス", "", null, false);

    cache.addIfAbsent(List.of(profile));
    cache.put(profile);

    assertThat(cache.getAll(List.of(7L))).isEmpty();
    verifyNoInteractions(redis);
  }
}
