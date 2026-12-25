package com.okimoto.chat.realtime.service;

import com.okimoto.chat.realtime.websocket.ConnectionRegistry;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.session.SessionRepository;
import org.springframework.stereotype.Component;

/**
 * つながっている接続のログインを、決まった間隔（既定は60秒）で確かめ直す（docs/api.md 4.1、N-41）。ログインの状態がもう無ければ、{@code 4401} で閉じる。
 *
 * <p>ログインが消えたときは、ふだんは Spring Session の通知ですぐに閉じる（{@link
 * ConnectionRegistry#onLoginDestroyed}）。これは、その通知が届かなかったとき（Redis
 * の障害のあいだに消えた、など）の備え。参加しているかは確かめ直さない。会話・ワークスペースの知らせは、配るたびに DB で今の参加者を確かめるため（{@code
 * websocket.EventDelivery}）
 */
@Component
public class LoginRecheck {

  private final ConnectionRegistry registry;
  private final SessionRepository<?> sessions;

  public LoginRecheck(ConnectionRegistry registry, SessionRepository<?> sessions) {
    this.registry = registry;
    this.sessions = sessions;
  }

  @Scheduled(
      fixedDelayString = "${app.websocket.login-recheck-interval}",
      initialDelayString = "${app.websocket.login-recheck-interval}")
  public void run() {
    registry.closeLoggedOut(loginId -> sessions.findById(loginId) != null);
  }
}
