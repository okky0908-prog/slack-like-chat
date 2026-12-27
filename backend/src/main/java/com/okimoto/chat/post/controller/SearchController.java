package com.okimoto.chat.post.controller;

import com.okimoto.chat.post.calc.SearchCondition;
import com.okimoto.chat.post.service.SearchService;
import com.okimoto.chat.post.service.SearchService.SearchResult;
import java.time.Instant;
import org.jspecify.annotations.Nullable;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** 投稿の検索（docs/api.md 2.6） */
@RestController
public class SearchController {

  private final SearchService search;

  public SearchController(SearchService search) {
    this.search = search;
  }

  /** 条件の意味は {@link SearchCondition}。{@code olderThan} は、続きを取るときの、前に返した最後の投稿の ID */
  @GetMapping("/api/workspaces/{workspaceId}/search")
  SearchResult search(
      @PathVariable long workspaceId,
      @RequestParam(required = false) @Nullable String q,
      @RequestParam(required = false) @Nullable Long from,
      @RequestParam(required = false) @Nullable Long in,
      @RequestParam(required = false) @Nullable Instant after,
      @RequestParam(required = false) @Nullable Instant before,
      @RequestParam(required = false) @Nullable Long olderThan,
      Authentication authentication) {
    return search.search(
        workspaceId,
        Long.parseLong(authentication.getName()),
        new SearchCondition(q, from, in, after, before),
        olderThan);
  }
}
