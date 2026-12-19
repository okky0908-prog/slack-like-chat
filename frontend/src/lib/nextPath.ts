/**
 * ログインのあとに戻る先（docs/screens.md 2.1）。このアプリの中の URL（`/` で始まる道）だけを使い、ほかはトップにする。
 * `//evil.example` や `/\evil.example` は、ブラウザが別のサイトとして読むので断る（外のサイトへ飛ばされないように）
 */
export function safeNext(raw: string | null): string {
  if (raw === null || !raw.startsWith('/') || raw.startsWith('//') || raw.startsWith('/\\')) {
    return '/'
  }
  return raw
}

/** S-01 と S-02 を行き来しても戻り先を覚えておくよう、リンクに `?next=` を付ける（トップなら付けない） */
export function withNext(path: string, next: string): string {
  return next === '/' ? path : `${path}?next=${encodeURIComponent(next)}`
}
