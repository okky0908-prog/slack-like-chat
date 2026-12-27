package com.okimoto.chat.post.calc;

import java.util.HashSet;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.commonmark.node.Image;
import org.commonmark.node.Link;
import org.commonmark.node.Node;
import org.commonmark.node.Text;
import org.commonmark.parser.Parser;
import org.jspecify.annotations.Nullable;

/**
 * 本文の中の、メンションの書き方をしているユーザーID（docs/features.md F-37）。参加者かどうかは、ここでは見ない。
 *
 * <p>マークダウンとして読み、ただの文字のところだけを探す。コード・リンク・画像・HTML の中は探さない。 直前が半角英数字のもの（メールアドレスなど）も除く。画面の表示（{@code
 * frontend/src/lib/markdown.ts}）と同じ決まりにする
 */
public final class Mentions {

  /** 入れ子の深さは、部品が既定で100までに抑える（悪意のある本文で落ちないように） */
  private static final Parser PARSER = Parser.builder().build();

  /** ユーザーID の決まり（4〜20文字）は {@code SignupRules} と同じ */
  private static final Pattern MENTION =
      Pattern.compile("(?<![A-Za-z0-9])@([A-Za-z0-9_]{4,20})(?![A-Za-z0-9_])");

  /** 画面では、メールアドレスもリンクになる（終わりが数字・{@code -}・{@code _} ならならない） */
  private static final Pattern EMAIL =
      Pattern.compile("[-.\\w+]++@[-\\w]++(?:\\.[-\\w]++)++(?<![-\\d_])");

  /** 画面では、書かれたままの URL もリンクになる */
  private static final Pattern URL = Pattern.compile("(?i)(https?://|www\\.)\\S+");

  private Mentions() {}

  /** 小文字にしたユーザーID */
  public static Set<String> usernames(String body) {
    Set<String> found = new HashSet<>();
    if (body.indexOf('@') < 0) {
      return found;
    }
    Node root = PARSER.parse(body);
    for (Node node = root; node != null; node = next(node, root)) {
      if (node instanceof Text text) {
        Matcher matcher = MENTION.matcher(withoutLinks(text.getLiteral()));
        while (matcher.find()) {
          found.add(matcher.group(1).toLowerCase(Locale.ROOT));
        }
      }
    }
    return found;
  }

  private static String withoutLinks(String text) {
    return EMAIL.matcher(URL.matcher(text).replaceAll(" ")).replaceAll(" ");
  }

  /** 書かれた順の次。リンクと画像の中には入らない */
  private static @Nullable Node next(Node node, Node root) {
    boolean skipsInside = node instanceof Link || node instanceof Image;
    if (!skipsInside && node.getFirstChild() != null) {
      return node.getFirstChild();
    }
    Node current = node;
    while (current != root) {
      if (current.getNext() != null) {
        return current.getNext();
      }
      current = current.getParent();
    }
    return null;
  }
}
