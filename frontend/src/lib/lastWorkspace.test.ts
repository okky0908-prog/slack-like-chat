import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import {
  pickConversation,
  pickWorkspace,
  rememberChannel,
  rememberedChannel,
  rememberWorkspace,
} from './lastWorkspace'

const DEV = { id: 7, name: '開発', role: 'owner' as const, generalChannelId: 70, hasUnread: false }
const SALES = {
  id: 8,
  name: '営業',
  role: 'member' as const,
  generalChannelId: 80,
  hasUnread: false,
}

beforeEach(() => {
  localStorage.clear()
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('最後に開いていたワークスペース', () => {
  test('覚えていなければ_一覧の先頭', () => {
    expect(pickWorkspace(1, [DEV, SALES])).toBe(DEV)
  })

  test('覚えたものが一覧にあれば_それを選ぶ', () => {
    rememberWorkspace(1, 8)

    expect(pickWorkspace(1, [DEV, SALES])).toBe(SALES)
  })

  test('人ごとに覚える', () => {
    rememberWorkspace(2, 8)

    expect(pickWorkspace(1, [DEV, SALES])).toBe(DEV)
    expect(pickWorkspace(2, [DEV, SALES])).toBe(SALES)
  })

  test('一覧が空なら_選ばない', () => {
    rememberWorkspace(1, 8)

    expect(pickWorkspace(1, [])).toBeUndefined()
  })

  test('ブラウザに保存できない設定でも_失敗せずに一覧の先頭を選ぶ', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('denied', 'SecurityError')
    })
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('denied', 'SecurityError')
    })

    expect(() => rememberWorkspace(1, 8)).not.toThrow()
    expect(pickWorkspace(1, [DEV, SALES])).toBe(DEV)
  })
})

describe('最後に開いていたチャンネル（AC-F13-1）', () => {
  const JOINED = {
    channels: [{ conversationId: 70 }, { conversationId: 71 }, { conversationId: 72 }],
    dms: [{ conversationId: 80 }],
  }

  test('覚えていなければ_何も返さず_選ぶとgeneral', () => {
    expect(rememberedChannel(1, 7)).toBeNull()
    expect(pickConversation(1, DEV, JOINED)).toBe('/w/7/c/70')
  })

  test('覚えたものが参加しているチャンネルにあれば_それを選ぶ', () => {
    rememberChannel(1, 7, 72)

    expect(rememberedChannel(1, 7)).toBe(72)
    expect(pickConversation(1, DEV, JOINED)).toBe('/w/7/c/72')
  })

  test('AC-F13-1 覚えたものが DM なら_DM の道になる', () => {
    rememberChannel(1, 7, 80)

    expect(pickConversation(1, DEV, JOINED)).toBe('/w/7/d/80')
  })

  test('覚えたものに参加していなければ_generalを選ぶ', () => {
    rememberChannel(1, 7, 75)

    expect(pickConversation(1, DEV, JOINED)).toBe('/w/7/c/70')
  })

  test('ワークスペースごとと_人ごとに覚える', () => {
    rememberChannel(1, 7, 72)
    rememberChannel(1, 8, 81)
    rememberChannel(2, 7, 71)

    expect(rememberedChannel(1, 7)).toBe(72)
    expect(rememberedChannel(1, 8)).toBe(81)
    expect(rememberedChannel(2, 7)).toBe(71)
    expect(rememberedChannel(2, 8)).toBeNull()
  })

  test('ブラウザに保存できない設定でも_失敗せずにgeneralを選ぶ', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('denied', 'SecurityError')
    })
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('denied', 'SecurityError')
    })

    expect(() => rememberChannel(1, 7, 72)).not.toThrow()
    expect(rememberedChannel(1, 7)).toBeNull()
    expect(pickConversation(1, DEV, JOINED)).toBe('/w/7/c/70')
  })
})
