package com.okimoto.chat.post.service;

import com.okimoto.chat.common.calc.FieldError;
import com.okimoto.chat.common.service.ApiException;
import com.okimoto.chat.post.calc.Post;
import com.okimoto.chat.post.calc.SearchCondition;
import com.okimoto.chat.post.repository.SearchRepository;
import com.okimoto.chat.post.repository.SearchRepository.Found;
import com.okimoto.chat.profile.calc.UserSummary;
import java.util.List;
import java.util.Map;
import org.jspecify.annotations.Nullable;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

/** 投稿の検索（docs/api.md 2.6、docs/features.md F-38・F-43） */
@Service
public class SearchService {

  /** 一度に返す投稿の数（docs/features.md F-38） */
  private static final int PAGE_SIZE = 20;

  private final SearchRepository search;
  private final PostService posts;

  public SearchService(SearchRepository search, PostService posts) {
    this.search = search;
    this.posts = posts;
  }

  /** 検索の結果。{@code users} のほかは {@link Found} と同じ */
  public record SearchResult(
      int total, List<Post> posts, Map<Long, UserSummary> users, boolean hasMore) {}

  /**
   * 見られる会話の投稿を、新しい順に20件まで
   *
   * @param olderThan 続きを取るなら、前に返した最後の投稿の ID
   * @throws ApiException 条件が決まりの外（400）。ワークスペースのメンバーでない（404）
   */
  public SearchResult search(
      long workspaceId, long userId, SearchCondition condition, @Nullable Long olderThan) {
    List<FieldError> errors = condition.errors();
    if (!errors.isEmpty()) {
      throw ApiException.validation(errors);
    }
    Found found =
        search
            .search(workspaceId, userId, condition, olderThan, PAGE_SIZE)
            .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "NOT_FOUND"));
    return new SearchResult(
        found.total(), found.posts(), posts.users(found.posts()), found.hasMore());
  }
}
