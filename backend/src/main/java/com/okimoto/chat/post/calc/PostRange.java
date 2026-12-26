package com.okimoto.chat.post.calc;

/**
 * 投稿の一覧の、どこを取るか（docs/api.md 2.4）
 *
 * @param seq 基準の投稿の番号。{@link From#LATEST} では使わない
 */
public record PostRange(From from, long seq) {

  public enum From {
    /** 最新 */
    LATEST,
    /** この番号より前（上へ読み進める） */
    BEFORE,
    /** この番号より後（下へ読み進める） */
    AFTER,
    /** この番号の前後（この番号の投稿を含む） */
    AROUND
  }
}
