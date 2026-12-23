import { describe, expect, test } from 'vitest'
import type { Member } from './api/client'
import { filterMembers } from './members'

function member(id: number, username: string, displayName: string): Member {
  return { id, username, displayName, statusText: '', avatarUrl: null, role: 'member' }
}

const ALICE = member(1, 'alice', 'アリス')
const BOB = member(2, 'bob_k', 'Bob 佐藤')
const CAROL = member(3, 'carol', 'キャロル')
const ALL = [ALICE, BOB, CAROL]

describe('メンバーの絞り込み', () => {
  test('AC-F14-2 表示名の一部で絞り込む', () => {
    expect(filterMembers(ALL, '佐藤')).toEqual([BOB])
    expect(filterMembers(ALL, 'ャロ')).toEqual([CAROL])
  })

  test('AC-F14-2 ユーザーIDの一部で絞り込む', () => {
    expect(filterMembers(ALL, 'lic')).toEqual([ALICE])
    expect(filterMembers(ALL, '_k')).toEqual([BOB])
  })

  test('AC-F14-2 大文字と小文字_全角と半角を区別せず_前後の空白は除く', () => {
    expect(filterMembers(ALL, ' BOB ')).toEqual([BOB])
    expect(filterMembers(ALL, 'ＡＬＩ')).toEqual([ALICE])
  })

  test('空なら全員で_並びは変えない', () => {
    expect(filterMembers(ALL, '')).toEqual(ALL)
    expect(filterMembers(ALL, '  ')).toEqual(ALL)
  })

  test('どれにも合わなければ空', () => {
    expect(filterMembers(ALL, 'dave')).toEqual([])
  })
})
