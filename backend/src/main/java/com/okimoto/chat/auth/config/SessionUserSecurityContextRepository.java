package com.okimoto.chat.auth.config;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.servlet.http.HttpSession;
import java.util.List;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.DeferredSecurityContext;
import org.springframework.security.core.context.SecurityContext;
import org.springframework.security.core.context.SecurityContextImpl;
import org.springframework.security.web.context.HttpRequestResponseHolder;
import org.springframework.security.web.context.SecurityContextRepository;

/**
 * ログインの状態（Spring Session）に入れた人の ID から、本人を決める（docs/redis.md 3章）。
 *
 * <p>ログインの状態には、人の ID とログインした時刻だけを入れ、Spring Security の認証の情報そのもの（{@code SecurityContext}）は入れない。 JSON
 * で保存するので、クラスの形に頼るものを入れると、デプロイ中に新旧の版が混ざったときに読めなくなるため。 人の ID を入れるのはログインの API（{@code
 * auth.controller.LoginSessions}）
 */
public final class SessionUserSecurityContextRepository implements SecurityContextRepository {

  /** ログインの状態に入れる、人の ID の名前。JSON から読むと {@link Integer} か {@link Long} になる */
  public static final String USER_ID = "userId";

  @Override
  public DeferredSecurityContext loadDeferredContext(HttpServletRequest request) {
    // 本人が要るときに初めてログインの状態を読む（公開の API で、Valkey を読まないように）
    return new DeferredSecurityContext() {
      private SecurityContext context;

      @Override
      public SecurityContext get() {
        if (context == null) {
          context = load(request);
        }
        return context;
      }

      @Override
      public boolean isGenerated() {
        return get().getAuthentication() == null;
      }
    };
  }

  @Override
  @Deprecated
  public SecurityContext loadContext(HttpRequestResponseHolder holder) {
    return load(holder.getRequest());
  }

  @Override
  public void saveContext(
      SecurityContext context, HttpServletRequest request, HttpServletResponse response) {
    // ログインの API（auth.controller.LoginSessions）が、ログインの状態に人の ID を入れる。ここでは何も保存しない
  }

  @Override
  public boolean containsContext(HttpServletRequest request) {
    return userId(request) != null;
  }

  private static SecurityContext load(HttpServletRequest request) {
    Long userId = userId(request);
    if (userId == null) {
      return new SecurityContextImpl();
    }
    return new SecurityContextImpl(
        UsernamePasswordAuthenticationToken.authenticated(String.valueOf(userId), null, List.of()));
  }

  private static Long userId(HttpServletRequest request) {
    HttpSession session = request.getSession(false);
    if (session == null) {
      return null;
    }
    return session.getAttribute(USER_ID) instanceof Number number ? number.longValue() : null;
  }
}
