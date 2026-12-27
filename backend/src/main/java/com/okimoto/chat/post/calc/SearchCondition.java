package com.okimoto.chat.post.calc;

import com.okimoto.chat.common.calc.FieldError;
import com.okimoto.chat.common.calc.TextRules;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import org.jspecify.annotations.Nullable;

/**
 * 検索の条件（docs/features.md F-38・F-43）。すべてに合う投稿を探す。null は、絞り込まない
 *
 * @param q 探す言葉。空白で区切ると、すべての語を含むもの
 * @param authorId 投稿した人
 * @param conversationId チャンネルか DM
 * @param after この時刻以上
 * @param before この時刻未満
 */
public record SearchCondition(
    @Nullable String q,
    @Nullable Long authorId,
    @Nullable Long conversationId,
    @Nullable Instant after,
    @Nullable Instant before) {

  private static final int Q_MAX = 100;

  /** DB の日時に入る範囲。日時の列に入れられない遠い日付は断る */
  private static final Instant EARLIEST = Instant.parse("0001-01-01T00:00:00Z");

  private static final Instant LATEST = Instant.parse("9999-12-31T23:59:59Z");

  /** 違反。言葉は1〜100文字で、絞り込みがあればなくてもよい */
  public List<FieldError> errors() {
    List<FieldError> errors = new ArrayList<>();
    String code = q == null ? "REQUIRED" : TextRules.requiredTextError(q, Q_MAX);
    boolean narrowed =
        authorId != null || conversationId != null || after != null || before != null;
    if (code != null && !(narrowed && code.equals("REQUIRED"))) {
      errors.add(new FieldError("q", code));
    }
    if (isOutOfRange(after)) {
      errors.add(new FieldError("after", "INVALID_FORMAT"));
    }
    if (isOutOfRange(before)) {
      errors.add(new FieldError("before", "INVALID_FORMAT"));
    }
    return errors;
  }

  private static boolean isOutOfRange(@Nullable Instant time) {
    return time != null && (time.isBefore(EARLIEST) || time.isAfter(LATEST));
  }

  /** 探す語。空白（全角も）で区切る */
  public List<String> words() {
    return q == null
        ? List.of()
        : Arrays.stream(q.split("[\\s\\p{Z}]+")).filter(word -> !word.isEmpty()).toList();
  }
}
