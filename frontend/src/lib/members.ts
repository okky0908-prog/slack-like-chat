import type { Member } from './api/client'

/** 比べるための形。全角の英数字を半角にし（NFKC）、大文字と小文字をそろえる */
export function fold(text: string) {
  return text.normalize('NFKC').toLowerCase()
}

/**
 * S-23 の絞り込み（AC-F14-2）。表示名かユーザーID に、入れた文字が含まれる人だけを残す。
 * 大文字と小文字・全角と半角は区別せず、前後の空白は除く。空なら全員。並び（オーナーが先頭、あとは表示名の順）は変えない
 */
export function filterMembers(members: Member[], query: string): Member[] {
  // 空なら、空の文字列はどの名前にも含まれるので、全員が残る
  const needle = fold(query.trim())
  return members.filter(
    (m) => fold(m.displayName).includes(needle) || fold(m.username).includes(needle),
  )
}
