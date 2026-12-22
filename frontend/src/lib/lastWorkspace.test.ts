import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { pickWorkspace, rememberWorkspace } from './lastWorkspace'

const DEV = { id: 7, name: '開発', role: 'owner' as const, generalChannelId: 70 }
const SALES = { id: 8, name: '営業', role: 'member' as const, generalChannelId: 80 }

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
