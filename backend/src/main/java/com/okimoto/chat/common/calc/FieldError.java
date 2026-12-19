package com.okimoto.chat.common.calc;

/**
 * 入力の違反（docs/api.md 1.1 の {@code errors} の1件）。画面は {@code code} で見分け、文は画面の側で用意する
 *
 * @param field 項目の名前（JSON のキー）
 * @param code 理由（{@code REQUIRED}・{@code TOO_SHORT}・{@code TOO_LONG} など）
 */
public record FieldError(String field, String code) {}
