package com.okimoto.chat.post.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyCollection;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import com.okimoto.chat.activity.repository.ActivityRepository;
import com.okimoto.chat.activity.service.ActivityNotifier;
import com.okimoto.chat.common.service.ApiException;
import com.okimoto.chat.post.calc.Post;
import com.okimoto.chat.post.repository.PostRepository;
import com.okimoto.chat.post.repository.PostRepository.Change;
import com.okimoto.chat.post.repository.PostRepository.Creation;
import com.okimoto.chat.post.repository.PostRepository.Outcome;
import com.okimoto.chat.profile.calc.Profile;
import com.okimoto.chat.profile.calc.UserSummary;
import com.okimoto.chat.profile.service.ProfileService;
import com.okimoto.chat.read.repository.ReadCountRepository;
import com.okimoto.chat.read.repository.ReadRepository;
import com.okimoto.chat.realtime.redis.EventPublisher;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.dao.DataAccessResourceFailureException;

/** 確定した投稿だけを知らせる（docs/test-plan.md 4.2「確定後に知らせる」） */
class PostServiceTest {

  private static final UUID CLIENT_ID = UUID.fromString("00000000-0000-4000-8000-000000000001");
  private static final Post POST =
      new Post(
          120,
          3,
          null,
          7,
          45,
          45,
          "こんにちは",
          List.of(),
          List.of(),
          List.of(),
          0,
          null,
          Instant.EPOCH,
          null,
          null);

  private final PostRepository posts = mock(PostRepository.class);
  private final ProfileService profiles = mock(ProfileService.class);
  private final EventPublisher events = mock(EventPublisher.class);
  private final PostService service =
      new PostService(
          posts,
          profiles,
          events,
          mock(ReadRepository.class),
          mock(ActivityRepository.class),
          mock(ActivityNotifier.class),
          mock(ReadCountRepository.class));

  @BeforeEach
  void 書いた人() {
    when(profiles.profiles(anyCollection()))
        .thenReturn(Map.of(7L, new Profile(7, "alice", "アリス", "", null, false)));
  }

  private void repositoryReturns(Outcome outcome) {
    Post post = outcome == Outcome.CREATED || outcome == Outcome.EXISTING ? POST : null;
    when(posts.create(3, 7, CLIENT_ID, null, "こんにちは", List.of()))
        .thenReturn(new Creation(outcome, post));
  }

  @Test
  void AC_F30_1_保存が確定してから_会話の参加者に変更番号と投稿と人を知らせる() {
    repositoryReturns(Outcome.CREATED);
    when(posts.workspaceId(3)).thenReturn(5L);

    var created = service.create(3, 7, CLIENT_ID, null, "こんにちは", null);

    assertThat(created.isNew()).isTrue();
    var order = inOrder(posts, events);
    order.verify(posts).create(3, 7, CLIENT_ID, null, "こんにちは", List.of());
    order
        .verify(events)
        .publishToConversation(
            3,
            "post.changed",
            Map.of(
                "workspaceId",
                5L,
                "conversationId",
                3L,
                "changeSeq",
                45L,
                "post",
                POST,
                "users",
                Map.of(7L, new UserSummary("アリス", null, false))));
  }

  @Test
  void AC_F30_4_送り直しは_先にできた投稿を返し_もう一度は知らせない() {
    repositoryReturns(Outcome.EXISTING);

    var created = service.create(3, 7, CLIENT_ID, null, "こんにちは", null);

    assertThat(created.isNew()).isFalse();
    assertThat(created.post()).isEqualTo(POST);
    verifyNoInteractions(events);
  }

  @Test
  void 保存が取り消されたとき_失敗したときは_知らせない() {
    repositoryReturns(Outcome.NOT_FOUND);
    assertThatThrownBy(() -> service.create(3, 7, CLIENT_ID, null, "こんにちは", null))
        .isInstanceOfSatisfying(
            ApiException.class, e -> assertThat(e.code()).isEqualTo("NOT_FOUND"));

    when(posts.create(anyLong(), anyLong(), any(), any(), anyString(), any()))
        .thenThrow(new DataAccessResourceFailureException("確定できない"));
    assertThatThrownBy(() -> service.create(3, 7, CLIENT_ID, null, "こんにちは", null))
        .isInstanceOf(DataAccessResourceFailureException.class);

    verifyNoInteractions(events);
  }

  @Test
  void AC_F30_2_決まりの外の本文は_保存しない() {
    assertThatThrownBy(() -> service.create(3, 7, CLIENT_ID, null, " ", null))
        .isInstanceOfSatisfying(
            ApiException.class, e -> assertThat(e.code()).isEqualTo("VALIDATION_ERROR"));
    verifyNoInteractions(posts, events);
  }

  @Test
  void AC_F32_1_編集が確定してから知らせ_本文が同じで変わらなければ知らせない() {
    when(posts.edit(120, 7, "直した", false)).thenReturn(new Change(Outcome.CHANGED, POST));
    when(posts.edit(120, 7, "同じ", false)).thenReturn(new Change(Outcome.UNCHANGED, POST));

    assertThat(service.edit(120, 7, "同じ").post()).isEqualTo(POST);
    verifyNoInteractions(events);

    assertThat(service.edit(120, 7, "直した").post()).isEqualTo(POST);
    var order = inOrder(posts, events);
    order.verify(posts).edit(120, 7, "直した", false);
    order.verify(events).publishToConversation(eq(3L), eq("post.changed"), any());
  }

  @Test
  void AC_F32_4_断られた編集と削除は_理由を返し_知らせない() {
    when(posts.edit(120, 8, "直した", false)).thenReturn(new Change(Outcome.FORBIDDEN, null));
    when(posts.delete(120, 8)).thenReturn(new Change(Outcome.NOT_FOUND, null));

    assertThatThrownBy(() -> service.edit(120, 8, "直した"))
        .isInstanceOfSatisfying(
            ApiException.class, e -> assertThat(e.code()).isEqualTo("FORBIDDEN"));
    assertThatThrownBy(() -> service.delete(120, 8))
        .isInstanceOfSatisfying(
            ApiException.class, e -> assertThat(e.code()).isEqualTo("NOT_FOUND"));
    verifyNoInteractions(events);
  }
}
