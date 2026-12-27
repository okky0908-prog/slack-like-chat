package com.okimoto.chat.attachment.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.argThat;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.okimoto.chat.attachment.calc.Attachment;
import com.okimoto.chat.attachment.repository.AttachmentRepository;
import com.okimoto.chat.attachment.repository.AttachmentRepository.Pending;
import com.okimoto.chat.attachment.service.AttachmentService.Declared;
import com.okimoto.chat.common.repository.FileDeletionRepository;
import com.okimoto.chat.common.repository.FileStorage;
import com.okimoto.chat.common.repository.FileStorage.Head;
import com.okimoto.chat.common.service.ApiException;
import com.okimoto.chat.support.TestClock;
import java.net.URI;
import java.time.Instant;
import java.util.Optional;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.dao.DataAccessResourceFailureException;
import software.amazon.awssdk.core.exception.SdkClientException;

/** 添付のうち、本物では起こしにくい場合（S3 が失敗する、写す間に取り消される） */
class AttachmentServiceTest {

  private static final byte[] GIF = "GIF89a".getBytes();
  private static final Instant NOW = Instant.parse("2026-12-27T00:00:00Z");

  private final AttachmentRepository repository = mock(AttachmentRepository.class);
  private final FileStorage storage = mock(FileStorage.class);
  private final FileDeletionRepository deletions = mock(FileDeletionRepository.class);
  private final AttachmentService service =
      new AttachmentService(repository, storage, deletions, new TestClock(NOW));

  @BeforeEach
  void uploaded() {
    Attachment attachment = new Attachment(5, "image", "a.gif", 6, null, null);
    when(repository.pending(5, 7))
        .thenReturn(Optional.of(new Pending(attachment, "image/gif", "files/x", false)));
    when(storage.head("uploads/x", 512)).thenReturn(Optional.of(new Head(GIF, 6, "tag")));
  }

  private static void assertCode(Runnable call, String code) {
    assertThatThrownBy(call::run)
        .isInstanceOfSatisfying(ApiException.class, e -> assertThat(e.code()).isEqualTo(code));
  }

  @Test
  void AC_F35_3_確かめたのと同じ中身のときだけ写し_それから使えるようにする() {
    when(repository.verify(5, NOW, "uploads/x")).thenReturn(true);

    assertThat(service.complete(5, 7).id()).isEqualTo(5);

    verify(storage).copy("uploads/x", "tag", "files/x", "image/gif");
    verify(deletions, never()).add(anyString());
  }

  @Test
  void 写す間に取り消されたら_写したファイルを消す予定に入れ_404() {
    when(repository.verify(eq(5L), any(), anyString())).thenReturn(false);

    assertCode(() -> service.complete(5, 7), "NOT_FOUND");

    verify(deletions).add("files/x");
  }

  @Test
  void S3に届かなければ_503で断り_やり直せるように行を残す() {
    doThrow(SdkClientException.create("down"))
        .when(storage)
        .copy(anyString(), anyString(), anyString(), anyString());

    assertCode(() -> service.complete(5, 7), "UNAVAILABLE");

    verify(repository, never()).verify(anyLong(), any(), anyString());
    verify(repository, never()).deletePending(anyLong(), anyLong());
  }

  @Test
  void 本物とみなせない幅と高さは_分からないものとして残す() {
    when(repository.create(anyLong(), anyLong(), any())).thenReturn(Optional.of(5L));
    when(storage.uploadLink(anyString(), anyString(), anyLong())).thenReturn(URI.create("s3:u"));

    service.issue(3, 7, new Declared("a.gif", "image/gif", 6L, -1, 60));

    verify(repository)
        .create(eq(3L), eq(7L), argThat(f -> f.width() == null && f.height() == null));
  }

  @Test
  void 定期の片付けは_DBに届かなくても止まらない() {
    when(repository.deleteUnused(any(), anyInt()))
        .thenThrow(new DataAccessResourceFailureException("down"));

    assertThatCode(service::scheduled).doesNotThrowAnyException();
    verify(repository).deleteUnused(Instant.parse("2026-12-26T00:00:00Z"), 100);
  }
}
