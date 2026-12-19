package com.okimoto.chat.support;

import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.Base64;
import org.jspecify.annotations.Nullable;
import org.springframework.session.FindByIndexNameSessionRepository;
import org.springframework.session.Session;

/**
 * テスト用のログインの状態を、Valkey に直接作る。人の表に行を作らずに済むので、WebSocket などのログインの API のほかを確かめるテストで使う。
 *
 * <p>入れる中身は、ログインの API（auth.controller.LoginSessions）が入れるものと同じにする（人の ID と、人ごとに探すための名前。docs/redis.md
 * 3章）。使うテストは {@code @Import(TestLogins.class)} を付ける
 */
public class TestLogins {

  private final FindByIndexNameSessionRepository<Session> sessions;

  @SuppressWarnings("unchecked")
  public TestLogins(FindByIndexNameSessionRepository<? extends Session> sessions) {
    this.sessions = (FindByIndexNameSessionRepository<Session>) sessions;
  }

  /** ログインした状態を作る */
  public Login login(long userId) {
    return login(userId, null);
  }

  /** 期限を指定して、ログインした状態を作る */
  public Login login(long userId, @Nullable Duration maxInactive) {
    Session session = sessions.createSession();
    session.setAttribute(
        FindByIndexNameSessionRepository.PRINCIPAL_NAME_INDEX_NAME, String.valueOf(userId));
    session.setAttribute("userId", userId);
    if (maxInactive != null) {
      session.setMaxInactiveInterval(maxInactive);
    }
    sessions.save(session);
    return new Login(session.getId());
  }

  /** ログアウトと同じく、ログインの状態を消す */
  public void delete(Login login) {
    sessions.deleteById(login.sessionId());
  }

  /** ログインの状態。Cookie の値は、Spring Session の既定と同じく ID を Base64 にしたもの */
  public record Login(String sessionId) {
    public String cookie() {
      return Base64.getEncoder().encodeToString(sessionId.getBytes(StandardCharsets.UTF_8));
    }
  }
}
