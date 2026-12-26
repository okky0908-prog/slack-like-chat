package com.okimoto.chat.post.controller;

import com.okimoto.chat.common.service.ApiException;
import com.okimoto.chat.post.calc.Post;
import com.okimoto.chat.post.calc.PostRange;
import com.okimoto.chat.post.calc.PostRange.From;
import com.okimoto.chat.post.service.PostService;
import com.okimoto.chat.post.service.PostService.Created;
import com.okimoto.chat.post.service.PostService.PostList;
import com.okimoto.chat.profile.calc.UserSummary;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.jspecify.annotations.Nullable;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** 投稿と、投稿の一覧（docs/api.md 2.4） */
@RestController
public class PostController {

  private final PostService posts;

  public PostController(PostService posts) {
    this.posts = posts;
  }

  /** 本体の投稿。{@code before}・{@code after}・{@code around} は、どれか1つだけを送れる。なければ最新 */
  @GetMapping("/api/conversations/{conversationId}/posts")
  PostList list(
      @PathVariable long conversationId,
      @RequestParam(required = false) @Nullable Long before,
      @RequestParam(required = false) @Nullable Long after,
      @RequestParam(required = false) @Nullable Long around,
      Authentication authentication) {
    return posts.list(conversationId, userId(authentication), range(before, after, around));
  }

  private static PostRange range(
      @Nullable Long before, @Nullable Long after, @Nullable Long around) {
    List<PostRange> sent = new ArrayList<>();
    if (before != null) {
      sent.add(new PostRange(From.BEFORE, before));
    }
    if (after != null) {
      sent.add(new PostRange(From.AFTER, after));
    }
    if (around != null) {
      sent.add(new PostRange(From.AROUND, around));
    }
    if (sent.size() > 1) {
      throw ApiException.validation(List.of());
    }
    return sent.isEmpty() ? new PostRange(From.LATEST, 0) : sent.getFirst();
  }

  /** 投稿する。初めてなら 201、送り直しなら、先にできた投稿を 200 で返す */
  @PostMapping("/api/conversations/{conversationId}/posts")
  ResponseEntity<PostResponse> create(
      @PathVariable long conversationId, @RequestBody NewPost body, Authentication authentication) {
    Created created =
        posts.create(conversationId, userId(authentication), body.clientPostId(), body.body());
    return ResponseEntity.status(created.isNew() ? HttpStatus.CREATED : HttpStatus.OK)
        .body(new PostResponse(created.post(), created.users()));
  }

  private static long userId(Authentication authentication) {
    return Long.parseLong(authentication.getName());
  }

  /** 投稿するときに送るもの */
  record NewPost(@Nullable UUID clientPostId, @Nullable String body) {}

  record PostResponse(Post post, Map<Long, UserSummary> users) {}
}
