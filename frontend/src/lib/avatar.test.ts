import { describe, expect, test } from 'vitest'
import { AVATAR_MAX_BYTES, avatarFileError, avatarInitial } from './avatar'

describe('アバターがないときの1文字目（F-03）', () => {
  test.each([
    ['アリス', 'ア'],
    ['alice', 'a'],
    // 絵文字は1文字として扱う（つなげた絵文字・肌の色も分けない）
    ['👨‍👩‍👧家族', '👨‍👩‍👧'],
    ['👍🏽いいね', '👍🏽'],
    // 前の空白は飛ばす
    ['　 ボブ', 'ボ'],
  ])('%s → %s', (name, initial) => {
    expect(avatarInitial(name)).toBe(initial)
  })

  test('空なら_何も出さない', () => {
    expect(avatarInitial('')).toBe('')
  })
})

describe('送る前のアバターの大きさの確認（AC-F03-2）', () => {
  test('5MBちょうどは送れる', () => {
    expect(AVATAR_MAX_BYTES).toBe(5 * 1024 * 1024)
    expect(avatarFileError(new File([new Uint8Array(AVATAR_MAX_BYTES)], 'a.png'))).toBeNull()
  })

  test('5MBを1バイトでも超えたら_TOO_LARGE', () => {
    expect(avatarFileError(new File([new Uint8Array(AVATAR_MAX_BYTES + 1)], 'a.png'))).toBe(
      'TOO_LARGE',
    )
  })
})
