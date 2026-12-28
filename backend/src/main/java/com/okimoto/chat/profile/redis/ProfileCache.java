package com.okimoto.chat.profile.redis;

import com.okimoto.chat.profile.calc.Profile;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.Collection;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import org.jspecify.annotations.Nullable;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.data.redis.connection.RedisStringCommands.SetOption;
import org.springframework.data.redis.core.RedisCallback;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.script.RedisScript;
import org.springframework.data.redis.core.types.Expiration;
import org.springframework.stereotype.Component;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.json.JsonMapper;

/**
 * プロフィールのキャッシュ（docs/redis.md 6章）。キーは {@code chat:user:v1:{人の ID}}、値は JSON、期限は10分。
 *
 * <p>古い値を残さないため、読んだ値は「まだないときだけ」足し（{@link #addIfAbsent}）、変えた値は上書きする（{@link #put}）。 JSON
 * の形を変えるときは、キーの {@code v1} を上げる（デプロイ中に、新旧の版が同じキーを読み合わないように）。
 *
 * <p>Redis に届かないときは、{@code DataAccessException} をそのまま投げる（呼ぶ側が DB で答える）
 */
@Component
public class ProfileCache {

  private static final Logger log = LoggerFactory.getLogger(ProfileCache.class);

  static final Duration TTL = Duration.ofMinutes(10);

  /** KEYS：キー。ARGV：読んだときの値。同じ値のときだけ消す */
  private static final RedisScript<Long> DELETE_IF_SAME =
      RedisScript.of(
          """
          if redis.call('GET', KEYS[1]) == ARGV[1] then
            return redis.call('DEL', KEYS[1])
          end
          return 0
          """,
          Long.class);

  private final StringRedisTemplate redis;
  private final JsonMapper json;
  private final boolean enabled;

  /**
   * @param enabled false なら、読み書きせずに毎回 DB を読ませる（効果を測るときだけ。docs/test-plan.md 9.2）
   */
  public ProfileCache(
      StringRedisTemplate redis,
      JsonMapper json,
      @Value("${app.profile-cache.enabled}") boolean enabled) {
    this.enabled = enabled;
    this.redis = redis;
    this.json = json;
  }

  public static String key(long id) {
    return "chat:user:v1:" + id;
  }

  /** キャッシュにある人だけを返す（まとめて1回で読む） */
  public Map<Long, Profile> getAll(Collection<Long> ids) {
    if (!enabled || ids.isEmpty()) {
      return Map.of();
    }
    List<Long> order = List.copyOf(ids);
    // 値の並びはキーの並びと同じ。ないキーは null（パイプラインの中で呼んだときだけ、並びごと null）
    List<String> values =
        Objects.requireNonNull(
            redis.opsForValue().multiGet(order.stream().map(ProfileCache::key).toList()));
    Map<Long, Profile> found = new HashMap<>();
    for (int i = 0; i < order.size(); i++) {
      String value = values.get(i);
      Profile profile = value == null ? null : parse(order.get(i), value);
      if (profile != null) {
        found.put(profile.id(), profile);
      }
    }
    return found;
  }

  /** DB から読んだ値を、まだないときだけ足す（そのあいだに変えた人の新しい値を、古い値で上書きしないため） */
  public void addIfAbsent(Collection<Profile> profiles) {
    if (!enabled || profiles.isEmpty()) {
      return;
    }
    redis.executePipelined(
        (RedisCallback<Object>)
            connection -> {
              for (Profile profile : profiles) {
                connection
                    .stringCommands()
                    .set(
                        bytes(key(profile.id())),
                        bytes(json.writeValueAsString(profile)),
                        Expiration.from(TTL),
                        SetOption.ifAbsent());
              }
              return null;
            });
  }

  /** 変えた値で上書きする。DB の確定のあとに呼ぶ */
  public void put(Profile profile) {
    if (enabled) {
      redis.opsForValue().set(key(profile.id()), json.writeValueAsString(profile), TTL);
    }
  }

  /**
   * 読めない値（形を変えたのに版を上げ忘れた、など）は、ないものとして DB から読ませる。残すと {@link #addIfAbsent} で直せず、期限まで毎回 DB
   * を読むことになるので消す
   */
  private @Nullable Profile parse(long id, String value) {
    try {
      return json.readValue(value, Profile.class);
    } catch (JacksonException e) {
      log.warn("プロフィールのキャッシュを読めなかった（人の ID：{}）。消して DB から読み直す", id, e);
      deleteIfSame(id, value);
      return null;
    }
  }

  /** 読めなかった値を消す。読んだときと同じ値のときだけ（そのあいだに書かれた新しい値を消さないため） */
  public void deleteIfSame(long id, String unreadable) {
    redis.execute(DELETE_IF_SAME, List.of(key(id)), unreadable);
  }

  private static byte[] bytes(String text) {
    return text.getBytes(StandardCharsets.UTF_8);
  }
}
