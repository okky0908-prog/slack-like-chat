package com.okimoto.chat.post.calc;

import com.okimoto.chat.attachment.calc.Attachment;
import java.time.Instant;
import java.util.List;
import org.jspecify.annotations.Nullable;

/**
 * 投稿（docs/api.md 3.1）。REST でも WebSocket でも同じ形で返す。人によって違うもの（既読の数など）は入れない
 *
 * @param parentId 返信なら、元の投稿。本体の投稿なら null
 * @param seq 投稿が作られたときの変更番号。並び順に使い、変わらない
 * @param changeSeq 最後に変わったときの変更番号
 * @param body 書かれたままの本文。消えた投稿は null
 * @param mentions メンションとして出す相手。ID の小さい順
 * @param attachments 添付。付けた順
 * @param reactions リアクション。候補の順
 */
public record Post(
    long id,
    long conversationId,
    @Nullable Long parentId,
    long authorId,
    long seq,
    long changeSeq,
    @Nullable String body,
    List<Mention> mentions,
    List<Attachment> attachments,
    List<Reaction> reactions,
    int replyCount,
    @Nullable Instant lastReplyAt,
    Instant createdAt,
    @Nullable Instant editedAt,
    @Nullable Instant deletedAt) {}
