import { describe, expect, test } from 'vitest'
import type { Member } from './api/client'
import { insertMention, mentionQuery, suggestMembers } from './mentions'

// メンションの入力の候補（docs/features.md F-37）

function member(id: number, username: string, displayName: string): Member {
  return { id, username, displayName, statusText: '', avatarUrl: null, role: 'member' }
}

describe('カーソルの前の @ を見つける', () => {
  test.each([
    { text: '@', query: '' },
    { text: 'こんにちは@たな', query: 'たな' },
    { text: '1行目\n@tan', query: 'tan' },
    { text: '(@tan', query: 'tan' },
    { text: '＠tan', query: 'tan' },
    { text: 'mail@tan', query: null },
    { text: '@tanaka です', query: null },
    { text: 'なし', query: null },
  ])('$text → $query', ({ text, query }) => {
    expect(mentionQuery(text, text.length)?.query ?? null).toBe(query)
  })

  test('カーソルより後ろは見ない', () => {
    expect(mentionQuery('@tanaka さん', 4)).toEqual({ start: 0, query: 'tan' })
  })
})

describe('AC-F37-1 候補の絞り込み', () => {
  const members = [
    member(1, 'alice_01', '自分'),
    member(2, 'tanaka', '田中'),
    member(3, 'sato_99', 'Tanabe'),
    member(4, 'mitani', '三谷'),
  ]
  const names = (query: string) => suggestMembers(members, query, 1).map((m) => m.id)

  test('表示名とユーザーID で探し_前から合うものを先に出し_自分は出さない', () => {
    expect(names('')).toEqual([2, 3, 4])
    expect(names('ＴＡＮ')).toEqual([2, 3, 4])
    expect(names('ta')).toEqual([2, 3, 4])
    expect(names('三')).toEqual([4])
    expect(names('ita')).toEqual([4])
    expect(names('自分')).toEqual([])
  })

  test('8人までにする', () => {
    const many = Array.from({ length: 20 }, (_, i) => member(i + 10, `user_${i}`, `人${i}`))
    expect(suggestMembers(many, 'user', 1)).toHaveLength(8)
  })
})

test('選ぶと_@ユーザーID と空白が入り_カーソルはその後ろになる', () => {
  expect(insertMention('ねえ@たなさん', 2, 5, 'tanaka')).toEqual({
    text: 'ねえ@tanaka さん',
    caret: 10,
  })
  // 前後の _ が斜体の記法にならないように
  expect(insertMention('@', 0, 1, '_bob_').text).toBe('@\\_bob_ ')
})
