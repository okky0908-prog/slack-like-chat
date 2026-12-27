package com.okimoto.chat.profile.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.okimoto.chat.common.repository.FileDeletionRepository;
import com.okimoto.chat.common.repository.FileStorage;
import com.okimoto.chat.common.service.ApiException;
import com.okimoto.chat.profile.calc.Profile;
import com.okimoto.chat.profile.repository.ProfileRepository;
import com.okimoto.chat.realtime.redis.EventPublisher;
import com.okimoto.chat.realtime.repository.ChangeRepository;
import com.okimoto.chat.realtime.service.Announcer;
import java.net.URI;
import java.util.Optional;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.dao.DataAccessResourceFailureException;
import software.amazon.awssdk.core.exception.SdkClientException;

/** アバターのうち、本物では起こしにくい場合（S3・DB が失敗する、途中で退会している）と、見られない場合 */
class AvatarServiceTest {

  private static final byte[] PNG = {(byte) 0x89, 'P', 'N', 'G', 0x0D, 0x0A, 0x1A, 0x0A};
  private static final String KEY = "avatars/7/abc";
  private static final Profile WITH_AVATAR = new Profile(7, "alice", "Alice", "", KEY, false);

  private final ProfileRepository repository = mock(ProfileRepository.class);
  private final ProfileService profiles = mock(ProfileService.class);
  private final FileStorage storage = mock(FileStorage.class);
  private final FileDeletionRepository deletions = mock(FileDeletionRepository.class);
  private final AvatarService service =
      new AvatarService(
          repository,
          profiles,
          storage,
          deletions,
          new Announcer(mock(EventPublisher.class), mock(ChangeRepository.class)));

  private static void assertCode(Runnable call, String code) {
    assertThatThrownBy(call::run)
        .isInstanceOfSatisfying(ApiException.class, e -> assertThat(e.code()).isEqualTo(code));
  }

  @Test
  void 送ると_中身の形式で置き_DBを変えてからキャッシュを上書きする() {
    when(repository.setAvatar(eq(7L), anyString())).thenReturn(Optional.of(WITH_AVATAR));

    assertThat(service.upload(7, PNG)).isEqualTo(WITH_AVATAR);

    ArgumentCaptor<String> key = ArgumentCaptor.forClass(String.class);
    verify(storage).put(key.capture(), eq(PNG), eq("image/png"));
    assertThat(key.getValue()).startsWith("avatars/7/");
    verify(repository).setAvatar(7, key.getValue());
    verify(profiles).remember(WITH_AVATAR);
  }

  @Test
  void AC_F03_4_使えない形式なら_S3にもDBにも行かずに400() {
    assertCode(() -> service.upload(7, "text".getBytes()), "VALIDATION_ERROR");
    verify(storage, never()).put(anyString(), any(), anyString());
    verify(repository, never()).setAvatar(anyLong(), any());
  }

  @Test
  void ファイルがなければ_S3にもDBにも行かずに400() {
    assertCode(() -> service.upload(7, null), "VALIDATION_ERROR");
    verify(storage, never()).put(anyString(), any(), anyString());
  }

  @Test
  void S3に置けなければ_503で断り_DBは変えない() {
    doThrow(SdkClientException.create("down")).when(storage).put(anyString(), any(), anyString());

    assertCode(() -> service.upload(7, PNG), "UNAVAILABLE");
    verify(repository, never()).setAvatar(anyLong(), any());
  }

  @Test
  void 置いたあとにDBで失敗しても_置いたファイルは消す予定に入れない() {
    // 確定したのに応答だけ失われた（接続が切れた）場合もこの失敗になる。消すと、使っているアバターが消えて直せない。
    // 結果が分からないときは、置いたファイルが残るのを許す
    when(repository.setAvatar(eq(7L), anyString()))
        .thenThrow(new DataAccessResourceFailureException("down"));

    assertThatThrownBy(() -> service.upload(7, PNG))
        .isInstanceOf(DataAccessResourceFailureException.class);

    verify(deletions, never()).add(anyString());
  }

  @Test
  void 置いたあとに退会していたら_置いたファイルを消す予定に入れ_401() {
    when(repository.setAvatar(eq(7L), anyString())).thenReturn(Optional.empty());

    assertCode(() -> service.upload(7, PNG), "UNAUTHENTICATED");

    ArgumentCaptor<String> key = ArgumentCaptor.forClass(String.class);
    verify(storage).put(key.capture(), any(), anyString());
    verify(deletions).add(key.getValue());
    verify(profiles, never()).remember(any());
  }

  @Test
  void 外すと_キャッシュを上書きする_退会していたら401() {
    Profile without = new Profile(7, "alice", "Alice", "", null, false);
    when(repository.setAvatar(7, null)).thenReturn(Optional.of(without));
    assertThat(service.remove(7)).isEqualTo(without);
    verify(profiles).remember(without);

    when(repository.setAvatar(8, null)).thenReturn(Optional.empty());
    assertCode(() -> service.remove(8), "UNAUTHENTICATED");
  }

  @Test
  void 見られるアバターは_署名付きURLを返す() {
    when(repository.visibleAvatarKey(8, 7)).thenReturn(Optional.of(KEY));
    when(storage.link(KEY)).thenReturn(URI.create("http://s3.example/avatars/7/abc?sig"));

    assertThat(service.link(8, 7)).isEqualTo(URI.create("http://s3.example/avatars/7/abc?sig"));
  }

  @Test
  void 見られない人_アバターのない人_退会した人は_404() {
    // どれも、DB が置き場所を返さない（ProfileRepository.visibleAvatarKey）
    when(repository.visibleAvatarKey(8, 7)).thenReturn(Optional.empty());

    assertCode(() -> service.link(8, 7), "NOT_FOUND");
    verify(storage, never()).link(anyString());
  }
}
