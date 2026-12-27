import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import {
  forgetDrafts,
  forgetWorkspaceDrafts,
  keepChannelDrafts,
  keepDraftsOf,
  keepWorkspaceDrafts,
  loadDraft,
  saveDraft,
  type DraftPlace,
} from './drafts'

// 下書きの保存（docs/features.md F-42）

const channel = (conversationId: number, overrides: Partial<DraftPlace> = {}): DraftPlace => ({
  userId: 1,
  workspaceId: 7,
  kind: 'c',
  conversationId,
  ...overrides,
})

beforeEach(() => localStorage.clear())
afterEach(() => vi.restoreAllMocks())

/** places に下書きを入れて forget を行い、残ったものを返す */
function left(places: DraftPlace[], forget: () => void) {
  for (const place of places) {
    saveDraft(place, 'かきかけ')
  }
  forget()
  return places.filter((place) => loadDraft(place) !== '')
}

test('AC-F42-1 場所と人ごとに_書いたとおりに残し_空にすると消える', () => {
  saveDraft(channel(70), ' 1行目\n2行目 ')
  expect(loadDraft(channel(70))).toBe(' 1行目\n2行目 ')
  expect(loadDraft(channel(71))).toBe('')
  expect(loadDraft(channel(70, { userId: 2 }))).toBe('')

  saveDraft(channel(70), '')
  expect(loadDraft(channel(70))).toBe('')
  expect(localStorage).toHaveLength(0)
})

test('AC-F42-1 スレッドごとに分かれ_AC-F42-5 チャンネルを見られなくなると一緒に消える', () => {
  const threads = [channel(71, { rootId: 5 }), channel(71, { rootId: 6 })]
  saveDraft(threads[0], '返信')
  expect(loadDraft(threads[0])).toBe('返信')
  expect(loadDraft(threads[1])).toBe('')
  expect(loadDraft(channel(71))).toBe('')

  expect(left([channel(71), ...threads], () => keepChannelDrafts(7, [71]))).toHaveLength(3)
  expect(left([channel(71), ...threads], () => keepChannelDrafts(7, [70]))).toEqual([])
})

test('AC-F42-3 すべて消しても_ほかの覚えは残す', () => {
  localStorage.setItem('chat:lastWorkspace:1', '7')

  expect(left([channel(70), channel(71)], forgetDrafts)).toEqual([])
  expect(localStorage.getItem('chat:lastWorkspace:1')).toBe('7')
})

test('AC-F42-4 ログインした人のものだけを残す', () => {
  const mine = channel(70)
  const others = [channel(70, { userId: 2 }), channel(70, { userId: 11 })]

  expect(left([mine, ...others], () => keepDraftsOf(1))).toEqual([mine])
})

describe('AC-F42-5 見られなくなった場所の下書きを消す', () => {
  const general = channel(70)
  const secret = channel(71)
  const dm = channel(72, { kind: 'd' })
  const elsewhere = channel(80, { workspaceId: 8 })
  const all = [general, secret, dm, elsewhere]

  test('参加していないチャンネル（DM とほかのワークスペースは残す）', () => {
    expect(left(all, () => keepChannelDrafts(7, [70]))).toEqual([general, dm, elsewhere])
  })

  test('見られないワークスペース', () => {
    expect(left(all, () => forgetWorkspaceDrafts(7))).toEqual([elsewhere])
  })

  test('参加していないワークスペース', () => {
    expect(left(all, () => keepWorkspaceDrafts([7]))).toEqual([general, secret, dm])
  })
})

test('ブラウザに保存できなくても_失敗にしない', () => {
  const refuse = () => {
    throw new DOMException('止めている', 'SecurityError')
  }
  vi.stubGlobal('localStorage', {
    getItem: refuse,
    setItem: refuse,
    removeItem: refuse,
    key: refuse,
    get length() {
      return refuse()
    },
  })
  try {
    saveDraft(channel(70), 'a')
    saveDraft(channel(70), '')
    forgetDrafts()
    expect(loadDraft(channel(70))).toBe('')
  } finally {
    vi.unstubAllGlobals()
  }
})
