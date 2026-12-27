package com.okimoto.chat.auth.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.okimoto.chat.auth.redis.UserSessions;
import com.okimoto.chat.auth.repository.UserRepository;
import com.okimoto.chat.auth.repository.UserRepository.Account;
import com.okimoto.chat.auth.repository.UserRepository.Withdrawal;
import com.okimoto.chat.channel.repository.ChannelRepository;
import com.okimoto.chat.common.service.ApiException;
import com.okimoto.chat.profile.service.ProfileService;
import com.okimoto.chat.realtime.redis.EventPublisher;
import com.okimoto.chat.realtime.repository.ChangeRepository;
import com.okimoto.chat.realtime.service.Announcer;
import com.okimoto.chat.workspace.repository.WorkspaceRepository;
import java.util.Optional;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.data.redis.RedisConnectionFailureException;

/** パスワードの変更と退会のうち、本物の DB・Valkey では起こしにくい場合（Valkey が途中で使えない、同時に退会した） */
class AccountServiceTest {

  private final UserRepository users = mock(UserRepository.class);
  private final PasswordGate gate = mock(PasswordGate.class);
  private final UserSessions sessions = mock(UserSessions.class);
  private final ProfileService profiles = mock(ProfileService.class);
  private final AccountService service =
      new AccountService(
          users,
          gate,
          sessions,
          profiles,
          mock(WorkspaceRepository.class),
          mock(ChannelRepository.class),
          new Announcer(mock(EventPublisher.class), mock(ChangeRepository.class)));

  @BeforeEach
  void 正しいパスワードの人() {
    when(users.findAccount(7)).thenReturn(Optional.of(new Account("alice", "hash")));
    when(gate.verify("alice", "correct horse", "hash")).thenReturn(true);
    when(gate.encode(anyString())).thenReturn("new hash");
    when(users.updatePassword(7, "new hash")).thenReturn(true);
    when(users.withdraw(7)).thenReturn(Withdrawal.WITHDRAWN);
  }

  private static String code(Throwable e) {
    return ((ApiException) e).code();
  }

  @Test
  void パスワードを変えたあとに_ほかのログインを消せなければ_変える前の失敗と分けた503() {
    // ほかのブラウザが使えるまま「変えた」と伝えない。変わったことは伝え、古いパスワードでの再送（失敗に数える）を防ぐ
    doThrow(new RedisConnectionFailureException("down")).when(sessions).deleteAllExcept(7, "s1");

    assertThatThrownBy(() -> service.changePassword(7, "correct horse", "battery staple", "s1"))
        .satisfies(e -> {
          assertThat(code(e)).isEqualTo("OTHER_SESSIONS_REMAIN");
          assertThat(((ApiException) e).status().value()).isEqualTo(503);
        });
  }

  @Test
  void パスワードの変更の途中で退会していたら_401() {
    when(users.updatePassword(7, "new hash")).thenReturn(false);

    assertThatThrownBy(() -> service.changePassword(7, "correct horse", "battery staple", "s1"))
        .satisfies(e -> assertThat(code(e)).isEqualTo("UNAUTHENTICATED"));
    verify(sessions, never()).deleteAllExcept(anyLong(), anyString());
  }

  @Test
  void すでに退会した人は_今のパスワードを確かめずに401() {
    when(users.findAccount(7)).thenReturn(Optional.empty());

    assertThatThrownBy(() -> service.withdraw(7, "correct horse"))
        .satisfies(e -> assertThat(code(e)).isEqualTo("UNAUTHENTICATED"));
    verify(gate, never()).verify(anyString(), anyString(), anyString());
  }

  @Test
  void AC_F04_4_オーナーのワークスペースがあれば_409で断り_ログインもキャッシュも変えない() {
    when(users.withdraw(7)).thenReturn(Withdrawal.OWNER_OF_WORKSPACE);

    assertThatThrownBy(() -> service.withdraw(7, "correct horse"))
        .satisfies(e -> {
          assertThat(code(e)).isEqualTo("OWNER_MUST_TRANSFER");
          assertThat(((ApiException) e).status().value()).isEqualTo(409);
        });
    verify(sessions, never()).deleteAll(anyLong());
    verify(profiles, never()).refresh(anyLong());
  }

  @Test
  void 確かめたあとに同時に退会していたら_401() {
    when(users.withdraw(7)).thenReturn(Withdrawal.NOT_FOUND);

    assertThatThrownBy(() -> service.withdraw(7, "correct horse"))
        .satisfies(e -> assertThat(code(e)).isEqualTo("UNAUTHENTICATED"));
    verify(profiles, never()).refresh(anyLong());
  }

  @Test
  void 退会したあとに_ログインを消せなくても成功にする() {
    // 退会は DB で確定している。残ったログインでは、自分の情報が 401 になる
    doThrow(new RedisConnectionFailureException("down")).when(sessions).deleteAll(7);

    assertThatCode(() -> service.withdraw(7, "correct horse")).doesNotThrowAnyException();
    verify(profiles).refresh(7);
  }

  @Test
  void 退会したあとに_キャッシュを直せなくても_ログインを消して成功にする() {
    doThrow(new DataAccessResourceFailureException("db down")).when(profiles).refresh(7);

    assertThatCode(() -> service.withdraw(7, "correct horse")).doesNotThrowAnyException();
    verify(sessions).deleteAll(7);
  }

  @Test
  void 決まりの外の今のパスワードは_BCryptに渡さず_空として確かめる() {
    // 73バイト以上は BCrypt が受け付けない。どのパスワードとも一致しないので、失敗として数える
    String tooLong = "a".repeat(73);

    assertThatThrownBy(() -> service.withdraw(7, tooLong))
        .satisfies(e -> assertThat(code(e)).isEqualTo("WRONG_PASSWORD"));
    verify(gate).verify("alice", "", "hash");
  }
}
