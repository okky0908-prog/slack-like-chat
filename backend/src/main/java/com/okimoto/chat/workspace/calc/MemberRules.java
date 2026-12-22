package com.okimoto.chat.workspace.calc;

import java.text.Collator;
import java.util.Comparator;
import java.util.List;
import java.util.Locale;

/** メンバー一覧の決まり（docs/features.md F-14） */
public final class MemberRules {

  private MemberRules() {}

  /** オーナーを先頭に、あとは表示名の順に並べる。表示名は日本語の辞書の順（大文字と小文字を区別しない。英字はかなより前）で比べ、同じなら ID の順にする */
  public static List<Member> sorted(List<Member> members) {
    Collator collator = Collator.getInstance(Locale.JAPANESE);
    Comparator<Member> order =
        Comparator.comparing((Member member) -> !member.owner())
            .thenComparing(member -> member.profile().displayName(), collator)
            .thenComparingLong(member -> member.profile().id());
    return members.stream().sorted(order).toList();
  }
}
