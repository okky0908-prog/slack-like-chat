package com.okimoto.chat.auth.redis;

import org.springframework.dao.DataAccessException;
import org.springframework.session.FindByIndexNameSessionRepository;
import org.springframework.session.Session;
import org.springframework.stereotype.Component;

/**
 * 人ごとのログインの状態（Spring Session の、人ごとに探せる方式。docs/redis.md 3章）。消すと、そのログインでつないだ WebSocket も {@code 4401}
 * で閉じる
 */
@Component
public class UserSessions {

  private final FindByIndexNameSessionRepository<? extends Session> sessions;

  public UserSessions(FindByIndexNameSessionRepository<? extends Session> sessions) {
    this.sessions = sessions;
  }

  /**
   * その人のログインを、1つを残してすべて消す（パスワードの変更。docs/features.md F-04）
   *
   * @param keepSessionId 残すログイン（変えたブラウザ）
   * @throws DataAccessException Valkey が使えない
   */
  public void deleteAllExcept(long userId, String keepSessionId) {
    for (String id : sessions.findByPrincipalName(String.valueOf(userId)).keySet()) {
      if (!id.equals(keepSessionId)) {
        sessions.deleteById(id);
      }
    }
  }

  /**
   * その人のログインを、すべて消す（退会）
   *
   * @throws DataAccessException Valkey が使えない
   */
  public void deleteAll(long userId) {
    for (String id : sessions.findByPrincipalName(String.valueOf(userId)).keySet()) {
      sessions.deleteById(id);
    }
  }
}
