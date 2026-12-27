package com.okimoto.chat.presence.service;

import com.okimoto.chat.common.service.ApiException;
import com.okimoto.chat.presence.redis.OnlineUsers;
import com.okimoto.chat.realtime.redis.EventPublisher;
import com.okimoto.chat.realtime.repository.ChangeRepository;
import java.util.Collection;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.dao.DataAccessException;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

/** オンライン状態（docs/redis.md 5章、F-60）。変わったときだけ、同じワークスペースの人に知らせる。Redis が使えないときは、表示が出ないだけにし、ほかの操作を止めない */
@Service
public class PresenceService {

  private static final Logger log = LoggerFactory.getLogger(PresenceService.class);

  private final OnlineUsers online;
  private final ChangeRepository people;
  private final EventPublisher events;

  public PresenceService(OnlineUsers online, ChangeRepository people, EventPublisher events) {
    this.online = online;
    this.people = people;
    this.events = events;
  }

  /** この人たちの画面がつながっている */
  public void seen(Collection<Long> userIds) {
    try {
      online.extend(userIds).forEach(id -> announce(id, true));
    } catch (DataAccessException e) {
      log.warn("オンライン状態を書けなかった。次の回に戻る", e);
    }
  }

  /** 期限を過ぎた人を片づける。どのサーバーで行っても、知らせるのは取り除いた1台だけ */
  public void sweep() {
    try {
      online.sweep().forEach(id -> announce(id, false));
    } catch (DataAccessException e) {
      log.warn("オンライン状態を片づけられなかった。次の回に行う", e);
    }
  }

  /**
   * ワークスペースのメンバーのうち、オンラインの人
   *
   * @throws ApiException メンバーでない（404）
   */
  public Set<Long> online(long workspaceId, long userId) {
    List<Long> members = people.members(workspaceId);
    if (!members.contains(userId)) {
      throw new ApiException(HttpStatus.NOT_FOUND, "NOT_FOUND");
    }
    try {
      return online.among(members);
    } catch (DataAccessException e) {
      log.warn("オンライン状態を読めなかった", e);
      return Set.of();
    }
  }

  /** 1人分の失敗で、ほかの人の知らせを止めない。失敗した分は、画面の取りこぼしの確認（F-40）で直る */
  private void announce(long userId, boolean isOnline) {
    try {
      events.publish(
          people.peers(userId), "presence.changed", Map.of("userId", userId, "online", isOnline));
    } catch (DataAccessException e) {
      log.warn("オンライン状態の変化を知らせられなかった（userId={}）", userId, e);
    }
  }
}
