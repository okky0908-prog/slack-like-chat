package com.okimoto.chat.profile.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyCollection;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.okimoto.chat.common.service.ApiException;
import com.okimoto.chat.profile.calc.Profile;
import com.okimoto.chat.profile.redis.ProfileCache;
import com.okimoto.chat.profile.repository.ProfileRepository;
import com.okimoto.chat.realtime.redis.EventPublisher;
import com.okimoto.chat.realtime.repository.ChangeRepository;
import com.okimoto.chat.realtime.service.Announcer;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.junit.jupiter.api.Test;
import org.springframework.data.redis.RedisConnectionFailureException;

/** プロフィールの読み書きのうち、本物の Redis では起こしにくい場合（Redis が使えない）と、DB に行かずに断る場合 */
class ProfileServiceTest {

  private static final Profile ALICE = new Profile(7, "alice", "Alice", "", null, false);

  private final ProfileRepository repository = mock(ProfileRepository.class);
  private final ProfileCache cache = mock(ProfileCache.class);
  private final ProfileService service =
      new ProfileService(
          repository,
          cache,
          new Announcer(mock(EventPublisher.class), mock(ChangeRepository.class)));

  @Test
  void キャッシュを読めなければ_DBから答える() {
    // キャッシュは速くするためだけのもの。止まっても、読むことは止めない（docs/non-functional.md 5.1）
    when(cache.getAll(anyCollection())).thenThrow(new RedisConnectionFailureException("down"));
    when(repository.findAll(List.of(7L))).thenReturn(List.of(ALICE));

    assertThat(service.profile(7)).contains(ALICE);
  }

  @Test
  void キャッシュに足せなくても_DBから読んだ値を返す() {
    when(cache.getAll(anyCollection())).thenReturn(Map.of());
    when(repository.findAll(List.of(7L))).thenReturn(List.of(ALICE));
    doThrow(new RedisConnectionFailureException("down")).when(cache).addIfAbsent(anyCollection());

    assertThat(service.profile(7)).contains(ALICE);
  }

  @Test
  void すべてキャッシュにあれば_DBを読まない() {
    when(cache.getAll(anyCollection())).thenReturn(Map.of(7L, ALICE));

    assertThat(service.profiles(List.of(7L))).isEqualTo(Map.of(7L, ALICE));
    verify(repository, never()).findAll(anyCollection());
  }

  @Test
  void 変えたあとキャッシュに書けなくても_変えた値を返す() {
    // DB は確定しているので、変更は成り立っている。キャッシュの古い値は10分で消える（docs/redis.md 6.2）
    Profile renamed = new Profile(7, "alice", "Bob", "", null, false);
    when(repository.update(7, "Bob", null)).thenReturn(Optional.of(renamed));
    doThrow(new RedisConnectionFailureException("down")).when(cache).put(any());

    assertThat(service.update(7, "Bob", null)).isEqualTo(renamed);
  }

  @Test
  void AC_F03_2_決まりの外なら_DBに行かずに400で断る() {
    assertThatThrownBy(() -> service.update(7, "", null))
        .isInstanceOfSatisfying(
            ApiException.class, e -> assertThat(e.code()).isEqualTo("VALIDATION_ERROR"));
    verify(repository, never()).update(anyLong(), any(), any());
  }

  @Test
  void いない人や退会した人なら401で断る() {
    when(repository.update(7, "Bob", null)).thenReturn(Optional.empty());

    assertThatThrownBy(() -> service.update(7, "Bob", null))
        .isInstanceOfSatisfying(
            ApiException.class, e -> assertThat(e.code()).isEqualTo("UNAUTHENTICATED"));
    verify(cache, never()).put(any());
  }
}
