package com.okimoto.chat.profile;

import static com.okimoto.chat.jooq.Tables.USERS;
import static org.assertj.core.api.Assertions.assertThat;

import com.okimoto.chat.auth.repository.UserRepository;
import com.okimoto.chat.profile.calc.Profile;
import com.okimoto.chat.profile.redis.ProfileCache;
import com.okimoto.chat.profile.service.ProfileService;
import com.okimoto.chat.support.TestcontainersConfiguration;
import java.time.Duration;
import java.util.List;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicLong;
import org.jooq.DSLContext;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.data.redis.core.RedisCallback;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.test.context.ActiveProfiles;

/**
 * プロフィールのキャッシュ（docs/redis.md 6章）を、本物の DB と Valkey で確かめる。
 *
 * <p>メモリが一杯のテストは、共通の Valkey の上限を変える（{@code LoginAttemptsTest} と同じ。テストのたびに戻す）
 */
@Import(TestcontainersConfiguration.class)
@SpringBootTest
@ActiveProfiles("test")
class ProfileCachingTest {

  private static final AtomicLong NAMES = new AtomicLong();

  @Autowired private ProfileService service;
  @Autowired private ProfileCache cache;
  @Autowired private UserRepository users;
  @Autowired private DSLContext db;
  @Autowired private StringRedisTemplate redis;

  @AfterEach
  void unlimited() {
    setMaxMemory("0");
  }

  private void setMaxMemory(String bytes) {
    redis.execute(
        (RedisCallback<Object>)
            connection -> {
              connection.serverCommands().setConfig("maxmemory", bytes);
              return null;
            });
  }

  private long newUser() {
    String username = "c" + Long.toString(System.nanoTime(), 36) + NAMES.incrementAndGet();
    return users.insert(username, "hash").orElseThrow();
  }

  /** キャッシュを通さずに、DB だけを書き換える（ほかのサーバーが書いた古い値などを作るため） */
  private void setDisplayNameInDb(long id, String displayName) {
    db.update(USERS).set(USERS.DISPLAY_NAME, displayName).where(USERS.ID.eq(id)).execute();
  }

  @Test
  void 読むと10分の期限でキャッシュに入り_次からはDBを読まない() {
    long id = newUser();

    String first = service.profile(id).orElseThrow().displayName();
    setDisplayNameInDb(id, "DBだけ変えた");

    assertThat(service.profile(id).orElseThrow().displayName()).isEqualTo(first);
    Long ttl = redis.getExpire(ProfileCache.key(id), TimeUnit.SECONDS);
    assertThat(ttl)
        .isBetween(Duration.ofMinutes(9).toSeconds(), Duration.ofMinutes(10).toSeconds());
  }

  @Test
  void まとめて読むと_キャッシュにある人とない人を合わせて返し_いない人は含めない() {
    long cached = newUser();
    long uncached = newUser();
    service.profile(cached);
    long missing = Long.MAX_VALUE;

    var profiles = service.profiles(List.of(cached, uncached, missing));

    assertThat(profiles).containsOnlyKeys(cached, uncached);
    assertThat(redis.hasKey(ProfileCache.key(uncached))).isTrue();
    assertThat(redis.hasKey(ProfileCache.key(missing))).isFalse();
  }

  @Test
  void 変えると_DBの確定のあとにキャッシュを新しい値で上書きする() {
    long id = newUser();
    service.profile(id);

    service.update(id, "新しい名前", "在宅");

    // DB を直接戻しても、キャッシュの新しい値が返る（上書きしたのがキャッシュだと分かる）
    setDisplayNameInDb(id, "古い名前");
    Profile profile = service.profile(id).orElseThrow();
    assertThat(profile.displayName()).isEqualTo("新しい名前");
    assertThat(profile.statusText()).isEqualTo("在宅");
    assertThat(redis.getExpire(ProfileCache.key(id), TimeUnit.SECONDS)).isPositive();
  }

  @Test
  void 古い値を読んだ人があとから足しても_新しい値を上書きしない() {
    // docs/redis.md 6.2 の順：A が DB から古い値を読む → B が DB を変えてキャッシュに書く → A がキャッシュに足す
    long id = newUser();
    Profile old = service.profiles(List.of(id)).get(id);
    redis.delete(ProfileCache.key(id));
    service.update(id, "新しい名前", null);

    cache.addIfAbsent(List.of(old));

    assertThat(service.profile(id).orElseThrow().displayName()).isEqualTo("新しい名前");
  }

  @Test
  void メモリが一杯でキャッシュに書けなくても_読むことも変えることもできる() {
    // docs/non-functional.md 5.1：キャッシュに書けないときは、使わずに DB から読む
    long id = newUser();
    setMaxMemory("1");

    assertThat(service.profile(id)).isPresent();
    assertThat(service.update(id, "新しい名前", null).displayName()).isEqualTo("新しい名前");
    assertThat(redis.hasKey(ProfileCache.key(id))).isFalse();
  }

  @Test
  void キャッシュの中身が読めなければ_ないものとしてDBから答え_キャッシュを直す() {
    long id = newUser();
    redis.opsForValue().set(ProfileCache.key(id), "{壊れた", Duration.ofMinutes(10));

    String first = service.profile(id).orElseThrow().displayName();

    // 直っていれば、次からはキャッシュから答える（DB だけ変えても、前の値が返る）
    setDisplayNameInDb(id, "DBだけ変えた");
    assertThat(service.profile(id).orElseThrow().displayName()).isEqualTo(first);
  }

  @Test
  void 読めない値を消すのは_読んだときと同じ値のときだけ() {
    // 読めない値を見たあと、消す前に、ほかの人が新しい値を書いた場合。新しい値まで消さない
    long id = newUser();
    Profile fresh = new Profile(id, "x", "新しい名前", "", null, false);
    cache.put(fresh);

    cache.deleteIfSame(id, "{壊れた");

    assertThat(cache.getAll(List.of(id))).containsEntry(id, fresh);
  }
}
