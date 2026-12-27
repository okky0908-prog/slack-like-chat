import type { Member } from './api/client'
import { fold } from './members'

/** 候補に出す人数 */
const SUGGESTIONS_MAX = 8

/**
 * カーソルの前の、書きかけのメンション（AC-F37-1）。start は @ の位置。なければ null。
 * 日本語の入力のまま打てるように、全角の ＠ でも候補を出す（選ぶと半角になる）
 */
export function mentionQuery(text: string, caret: number) {
  const found = /(?<![A-Za-z0-9])[@＠]([^\s@＠]*)$/.exec(text.slice(0, caret))
  return found && { start: found.index, query: found[1] }
}

/** 候補にする人。表示名かユーザーID が query で始まる人を先に、含む人をあとに出す。自分は出さない */
export function suggestMembers(members: Member[], query: string, meId: number): Member[] {
  const needle = fold(query)
  const names = (m: Member) => [fold(m.displayName), fold(m.username)]
  const others = members.filter((m) => m.id !== meId)
  const starts = others.filter((m) => names(m).some((name) => name.startsWith(needle)))
  const includes = others.filter(
    (m) => !starts.includes(m) && names(m).some((name) => name.includes(needle)),
  )
  return [...starts, ...includes].slice(0, SUGGESTIONS_MAX)
}

/** start から end までを、選んだ人の @ユーザーID に置き換える。caret は、そのあとのカーソルの位置 */
export function insertMention(text: string, start: number, end: number, username: string) {
  // 先頭の _ は、斜体の記法（_a_）にならないように \ を付ける
  const mention = `@${username.replace(/^_/, '\\_')} `
  return {
    text: text.slice(0, start) + mention + text.slice(end),
    caret: start + mention.length,
  }
}
