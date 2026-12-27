package com.okimoto.chat.post.calc;

import java.util.List;

/**
 * 1つの投稿に付いた、1種類の絵文字（docs/api.md 3.1）
 *
 * @param emoji {@link #EMOJIS} のどれか
 * @param userIds 付けた人。1人以上。ID の小さい順
 */
public record Reaction(String emoji, List<Long> userIds) {

  /** 候補（docs/features.md F-36）。👍 ❤️ 😂 🎉 😮 🙏 の順で、投稿にもこの順で出す */
  public static final List<String> EMOJIS =
      List.of("thumbs_up", "heart", "joy", "tada", "open_mouth", "pray");
}
