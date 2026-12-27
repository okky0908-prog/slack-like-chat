package com.okimoto.chat.typing.service;

import com.okimoto.chat.profile.calc.UserSummary;
import com.okimoto.chat.profile.service.ProfileService;
import com.okimoto.chat.realtime.redis.EventPublisher;
import com.okimoto.chat.typing.repository.TypingRepository;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.jspecify.annotations.Nullable;
import org.springframework.stereotype.Service;

/** 入力中（docs/features.md F-61）。保存せず、その会話を今見られる人に知らせるだけ */
@Service
public class TypingService {

  private final TypingRepository places;
  private final ProfileService profiles;
  private final EventPublisher events;

  public TypingService(TypingRepository places, ProfileService profiles, EventPublisher events) {
    this.places = places;
    this.profiles = profiles;
    this.events = events;
  }

  /** 参加していない場所・ない場所なら、何もしない */
  public void typing(long userId, long conversationId, @Nullable Long rootPostId) {
    if (!places.canType(userId, conversationId, rootPostId)) {
      return;
    }
    Map<String, Object> data = new HashMap<>();
    data.put("conversationId", conversationId);
    data.put("userId", userId);
    // 投稿したことのない人の名前は、画面が持っていないことがある
    data.put("user", UserSummary.of(profiles.profiles(List.of(userId)).get(userId)));
    if (rootPostId != null) {
      data.put("rootPostId", rootPostId);
    }
    events.publishToConversation(conversationId, "typing", data);
  }
}
