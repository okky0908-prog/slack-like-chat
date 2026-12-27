package com.okimoto.chat.post.controller;

import com.okimoto.chat.common.service.ApiException;
import com.okimoto.chat.post.calc.Post;
import com.okimoto.chat.post.calc.PostRange;
import com.okimoto.chat.post.calc.PostRange.From;
import com.okimoto.chat.post.service.PostService;
import com.okimoto.chat.post.service.PostService.ChangeList;
import com.okimoto.chat.post.service.PostService.Changed;
import com.okimoto.chat.post.service.PostService.Created;
import com.okimoto.chat.post.service.PostService.PostList;
import com.okimoto.chat.post.service.PostService.ReplyList;
import com.okimoto.chat.profile.calc.UserSummary;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.jspecify.annotations.Nullable;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** 投稿・返信・編集・削除・リアクションと、投稿とスレッドの一覧（docs/api.md 2.4） */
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

  /** 投稿の1件。{@code ?post=} の URL を開くときに、場所を知るために使う */
  @GetMapping("/api/posts/{postId}")
  PostResponse find(@PathVariable long postId, Authentication authentication) {
    return response(posts.find(postId, userId(authentication)));
  }

  /** スレッド。元の投稿と返信の一覧。取る場所の渡し方は、本体と同じ */
  @GetMapping("/api/posts/{postId}/replies")
  ReplyList replies(
      @PathVariable long postId,
      @RequestParam(required = false) @Nullable Long before,
      @RequestParam(required = false) @Nullable Long after,
      @RequestParam(required = false) @Nullable Long around,
      Authentication authentication) {
    return posts.replies(postId, userId(authentication), range(before, after, around));
  }

  /** 切れている間などに取りこぼした変更（docs/api.md 5章） */
  @GetMapping("/api/conversations/{conversationId}/changes")
  ChangeList changes(
      @PathVariable long conversationId, @RequestParam long since, Authentication authentication) {
    return posts.changes(conversationId, userId(authentication), since);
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
        posts.create(
            conversationId,
            userId(authentication),
            body.clientPostId(),
            body.parentId(),
            body.body(),
            body.attachmentIds());
    return ResponseEntity.status(created.isNew() ? HttpStatus.CREATED : HttpStatus.OK)
        .body(new PostResponse(created.post(), created.root(), created.users()));
  }

  /** 自分の投稿の本文を変える */
  @PatchMapping("/api/posts/{postId}")
  PostResponse edit(
      @PathVariable long postId, @RequestBody EditedPost body, Authentication authentication) {
    return response(posts.edit(postId, userId(authentication), body.body()));
  }

  /** 投稿を消す。切れている間も自分の画面から消せるように、消えたあとの投稿を返す */
  @DeleteMapping("/api/posts/{postId}")
  PostResponse delete(@PathVariable long postId, Authentication authentication) {
    return response(posts.delete(postId, userId(authentication)));
  }

  /** リアクションを付ける。何度送っても結果は同じ */
  @PutMapping("/api/posts/{postId}/reactions/{emoji}")
  PostResponse addReaction(
      @PathVariable long postId, @PathVariable String emoji, Authentication authentication) {
    return response(posts.react(postId, userId(authentication), emoji, true));
  }

  /** リアクションを外す。何度送っても結果は同じ */
  @DeleteMapping("/api/posts/{postId}/reactions/{emoji}")
  PostResponse removeReaction(
      @PathVariable long postId, @PathVariable String emoji, Authentication authentication) {
    return response(posts.react(postId, userId(authentication), emoji, false));
  }

  private static PostResponse response(Changed changed) {
    return new PostResponse(changed.post(), changed.root(), changed.users());
  }

  private static long userId(Authentication authentication) {
    return Long.parseLong(authentication.getName());
  }

  /** 投稿するときに送るもの。{@code parentId} は、返信なら元の投稿。{@code attachmentIds} は、確かめ終えた添付 */
  record NewPost(
      @Nullable UUID clientPostId,
      @Nullable Long parentId,
      @Nullable String body,
      @Nullable List<@Nullable Long> attachmentIds) {}

  /** 編集するときに送るもの */
  record EditedPost(@Nullable String body) {}

  /** {@code root} は、返信の数の変わった元の投稿。変わっていなければ null */
  record PostResponse(Post post, @Nullable Post root, Map<Long, UserSummary> users) {}
}
