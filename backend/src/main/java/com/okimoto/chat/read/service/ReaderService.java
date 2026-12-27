package com.okimoto.chat.read.service;

import com.okimoto.chat.common.service.ApiException;
import com.okimoto.chat.post.calc.Post;
import com.okimoto.chat.post.repository.PostRepository;
import com.okimoto.chat.profile.calc.UserSummary;
import com.okimoto.chat.profile.service.ProfileService;
import com.okimoto.chat.read.repository.ReadCountRepository;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

/** 読んだ人の一覧（docs/api.md 2.4、docs/features.md F-62） */
@Service
public class ReaderService {

  private final PostRepository posts;
  private final ReadCountRepository counts;
  private final ProfileService profiles;

  public ReaderService(PostRepository posts, ReadCountRepository counts, ProfileService profiles) {
    this.posts = posts;
    this.counts = counts;
    this.profiles = profiles;
  }

  /** {@code userIds} は ID の小さい順 */
  public record Readers(List<Long> userIds, Map<Long, UserSummary> users) {}

  /**
   * 自分の投稿を読んだ人
   *
   * @throws ApiException 他人の投稿（403）。ない・見られない・消えた投稿（404）
   */
  public Readers readers(long postId, long userId) {
    Post post =
        posts
            .find(postId, userId)
            .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "NOT_FOUND"));
    if (post.authorId() != userId) {
      throw new ApiException(HttpStatus.FORBIDDEN, "FORBIDDEN");
    }
    List<Long> userIds = counts.readers(postId);
    Map<Long, UserSummary> users = new HashMap<>();
    profiles.profiles(userIds).forEach((id, profile) -> users.put(id, UserSummary.of(profile)));
    return new Readers(userIds, users);
  }
}
