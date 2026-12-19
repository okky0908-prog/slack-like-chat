package com.okimoto.chat.auth.controller;

import com.okimoto.chat.auth.config.SessionUserSecurityContextRepository;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpSession;
import org.springframework.session.FindByIndexNameSessionRepository;

/** ログインの状態（Spring Session。docs/redis.md 3章）を作る・消す */
final class LoginSessions {

  private LoginSessions() {}

  /**
   * ログインした状態にする。このブラウザに前のログインの状態があれば、消してから新しく作る（docs/api.md 2.1）
   *
   * <ul>
   *   <li>ほかの人が用意したログインの状態の ID を、そのまま使わせないため
   *   <li>ID を付け替える（{@code changeSessionId}）のではなく作り直すのは、前のログインでつないだ WebSocket
   *       を閉じるため。付け替えだと、WebSocket は古い ID のまま残り、あとでログアウトしても閉じられない
   * </ul>
   */
  static void start(HttpServletRequest request, long userId) {
    HttpSession previous = request.getSession(false);
    if (previous != null) {
      previous.invalidate();
    }
    HttpSession session = request.getSession(true);
    // 人ごとに探すための名前（パスワードの変更・退会で、その人のほかのログインを消すため）
    session.setAttribute(
        FindByIndexNameSessionRepository.PRINCIPAL_NAME_INDEX_NAME, String.valueOf(userId));
    session.setAttribute(SessionUserSecurityContextRepository.USER_ID, userId);
  }

  /** このブラウザだけログアウトする。ログインの状態を消すと、そのログインでつないだ WebSocket も閉じる */
  static void end(HttpServletRequest request) {
    HttpSession session = request.getSession(false);
    if (session != null) {
      session.invalidate();
    }
  }
}
