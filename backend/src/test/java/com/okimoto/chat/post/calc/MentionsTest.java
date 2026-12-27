package com.okimoto.chat.post.calc;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Duration;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

/** 本文の中の、メンションの書き方のユーザーID（docs/features.md F-37） */
class MentionsTest {

  @Test
  void AC_F37_3_書かれたユーザーIDを_重ねずに小文字で返す() {
    assertThat(Mentions.usernames("@tanaka_01 と@SATO、（@tanaka_01）\n- **@suzuki**\n> @a_b_c です"))
        .containsExactlyInAnyOrder("tanaka_01", "sato", "suzuki", "a_b_c");
    // 前後に _ のあるユーザーID は、斜体と区別するために \ を付けて書く（画面の候補が付ける）
    assertThat(Mentions.usernames("@\\_bob_ さん")).containsExactly("_bob_");
    assertThat(Mentions.usernames("| 表 |\n|---|\n| @tanaka |")).containsExactly("tanaka");
    // 終わりが数字なら、メールアドレスのリンクにならない
    assertThat(Mentions.usernames("x-@tanaka.c1")).containsExactly("tanaka");
  }

  @ParameterizedTest
  @ValueSource(
      strings = {
        "mail@tanaka",
        "1@tanaka",
        "x-@tanaka.com",
        "`@tanaka`",
        "``a ` @tanaka``",
        "```\n@tanaka\n```",
        "    @tanaka",
        "[@tanaka](https://example.com)",
        "![@tanaka](https://example.com/a.png)",
        "https://example.com/@tanaka",
        "@abc",
        "@abcdefghijklmnopqrstu",
        "@ tanaka",
        "＠tanaka",
        "<div>\n@tanaka\n</div>",
        "",
      })
  void AC_F37_3_メールアドレス_コード_リンクの中などは_メンションにしない(String body) {
    assertThat(Mentions.usernames(body)).isEmpty();
  }

  @Test
  void 深い入れ子などの本文でも_落ちずに短い時間で終わる() {
    for (String part : List.of(">", "- ", "*a ", "[", "![a](", "`", "<a ", "@a", "http://a.")) {
      String body = part.repeat(4000 / part.length());
      org.junit.jupiter.api.Assertions.assertTimeoutPreemptively(
          Duration.ofSeconds(2), () -> Mentions.usernames(body), part);
    }
  }
}
