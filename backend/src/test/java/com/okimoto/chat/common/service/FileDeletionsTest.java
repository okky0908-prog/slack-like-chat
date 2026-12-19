package com.okimoto.chat.common.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.okimoto.chat.common.repository.FileDeletionRepository;
import com.okimoto.chat.common.repository.FileStorage;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.transaction.support.TransactionCallback;
import org.springframework.transaction.support.TransactionTemplate;
import software.amazon.awssdk.core.exception.SdkClientException;

/** S3 から消す予定表の片付け。S3 で消せたものだけを、予定表から外す（本物の S3 での動きは AvatarApiTest） */
class FileDeletionsTest {

  private final FileDeletionRepository deletions = mock(FileDeletionRepository.class);
  private final FileStorage storage = mock(FileStorage.class);
  private final TransactionTemplate transactions = mock(TransactionTemplate.class);
  private final FileDeletions service = new FileDeletions(deletions, storage, transactions);

  FileDeletionsTest() {
    when(transactions.execute(any()))
        .thenAnswer(call -> call.<TransactionCallback<?>>getArgument(0).doInTransaction(null));
  }

  @Test
  void S3で消せなかったものは予定表に残し_次の回でやり直す() {
    when(deletions.lockOldest(FileDeletions.BATCH)).thenReturn(List.of("a", "b", "c"));
    doThrow(SdkClientException.create("down")).when(storage).delete("b");

    assertThat(service.runOnce()).isEqualTo(2);

    verify(deletions).remove(List.of("a", "c"));
  }

  @Test
  void 予定がなければ_何もしない() {
    when(deletions.lockOldest(FileDeletions.BATCH)).thenReturn(List.of());

    assertThat(service.runOnce()).isZero();

    verify(deletions, never()).remove(any());
  }

  @Test
  void 定期処理は_DBに届かなくても止まらない() {
    when(deletions.lockOldest(FileDeletions.BATCH))
        .thenThrow(new DataAccessResourceFailureException("down"));

    service.scheduled();

    verify(storage, never()).delete(any());
  }
}
