/**
 * ログインのあとに戻る先（docs/screens.md 2.1）。このアプリの中の URL だけを使い、ほかはトップにする（外のサイトへ飛ばされないように）。
 * `//evil.example`・`/\evil.example` や、タブ・改行を混ぜた `/<タブ>/evil.example` は、ブラウザが別のサイトとして読む。
 * そこで、ブラウザと同じ読み方（URL）で読んでから、同じサイトかを確かめる
 */
export function safeNext(raw: string | null): string {
  if (raw === null || !raw.startsWith('/')) {
    return '/'
  }
  const url = new URL(raw, window.location.origin)
  if (url.origin !== window.location.origin) {
    return '/'
  }
  return url.pathname + url.search + url.hash
}

/** S-01 と S-02 を行き来しても戻り先を覚えておくよう、リンクに `?next=` を付ける（トップなら付けない） */
export function withNext(path: string, next: string): string {
  return next === '/' ? path : `${path}?next=${encodeURIComponent(next)}`
}
