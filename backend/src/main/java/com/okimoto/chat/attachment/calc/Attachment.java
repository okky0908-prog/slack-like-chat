package com.okimoto.chat.attachment.calc;

import org.jspecify.annotations.Nullable;

/**
 * 添付（docs/api.md 3.1）。中身は {@code GET /api/attachments/{id}/file} で読む
 *
 * @param kind {@code image} か {@code video}
 * @param width 読み込む前に場所を取るための大きさ。分からなければ null
 */
public record Attachment(
    long id,
    String kind,
    String fileName,
    long byteSize,
    @Nullable Integer width,
    @Nullable Integer height) {}
