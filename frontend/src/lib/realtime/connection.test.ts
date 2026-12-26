import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import {
  startConnection,
  type ConnectionStatus,
  type RealtimeEvent,
  type SocketHandlers,
} from './connection'

// WebSocket の状態遷移（docs/test-plan.md 5.3）。通信の部品は偽物にし、時計を進めて確かめる

interface FakeSocket {
  handlers: SocketHandlers
  close: ReturnType<typeof vi.fn<() => void>>
  abort: ReturnType<typeof vi.fn<() => void>>
}

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

function setup({ random = () => 1 }: { random?: () => number } = {}) {
  const sockets: FakeSocket[] = []
  const statuses: ConnectionStatus[] = []
  const events: RealtimeEvent[] = []
  const isLoggedIn = vi.fn<() => Promise<boolean>>(async () => true)
  const isSigningOut = vi.fn<() => boolean>(() => false)
  const onCatchUp = vi.fn<() => void>()
  const onSignedOut = vi.fn<() => void>()
  const stop = startConnection({
    open: (handlers) => {
      const socket = { handlers, close: vi.fn<() => void>(), abort: vi.fn<() => void>() }
      sockets.push(socket)
      return socket
    },
    isLoggedIn,
    isSigningOut,
    onStatus: (s) => statuses.push(s),
    onEvent: (e) => events.push(e),
    onCatchUp,
    onSignedOut,
    random,
  })
  const last = () => sockets.at(-1)!.handlers
  const ready = () => {
    last().onConnected()
    last().onEvent({ type: 'ready', data: {} })
  }
  return {
    sockets,
    statuses,
    events,
    isLoggedIn,
    isSigningOut,
    onCatchUp,
    onSignedOut,
    stop,
    last,
    ready,
  }
}

test('つないで ready が届くと_つながった状態になり_そこで初めて取りこぼしを確かめる', () => {
  const c = setup()
  expect(c.sockets).toHaveLength(1)

  c.last().onConnected()
  expect(c.onCatchUp).not.toHaveBeenCalled()
  expect(c.statuses).toEqual(['connecting'])

  c.last().onEvent({ type: 'ready', data: {} })
  expect(c.statuses).toEqual(['connecting', 'open'])
  expect(c.onCatchUp).toHaveBeenCalledTimes(1)
})

test('つながっている間は_resync で取りこぼしを確かめ_ほかの知らせはそのまま渡す', () => {
  const c = setup()
  c.ready()

  c.last().onEvent({ type: 'resync', data: {} })
  c.last().onEvent({ type: 'post.changed', data: { changeSeq: 3 } })

  expect(c.onCatchUp).toHaveBeenCalledTimes(2)
  expect(c.events).toEqual([{ type: 'post.changed', data: { changeSeq: 3 } }])
  vi.advanceTimersByTime(60_000)
  expect(c.sockets).toHaveLength(1)
})

test('購読しても5秒で ready が来なければ_切ってつなぎ直す', () => {
  const c = setup()
  c.last().onConnected()

  vi.advanceTimersByTime(4_999)
  expect(c.sockets[0].abort).not.toHaveBeenCalled()
  vi.advanceTimersByTime(1)

  expect(c.sockets[0].abort).toHaveBeenCalled()
  expect(c.statuses.at(-1)).toBe('offline')
  vi.advanceTimersByTime(1_000)
  expect(c.sockets).toHaveLength(2)
})

test('つなぎ始めて10秒たっても CONNECTED が来なければ_切ってつなぎ直す', () => {
  const c = setup()

  vi.advanceTimersByTime(10_000)

  expect(c.sockets[0].abort).toHaveBeenCalled()
  vi.advanceTimersByTime(1_000)
  expect(c.sockets).toHaveLength(2)
})

test.each([1012, 1006, 4408, 4001])(
  'AC-F40-4 つながったあとに %i で切れると_切断中になり_つなぎ直すと戻って取りこぼしを確かめる',
  (code) => {
    const c = setup()
    c.ready()

    c.last().onClosed(code)
    expect(c.statuses.at(-1)).toBe('offline')
    // ログインは確かめない（切れた理由がログインなら 4401 で届く）
    expect(c.isLoggedIn).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1_000)
    expect(c.sockets).toHaveLength(2)
    // つないでいる途中も、つながるまでは切断中のまま
    expect(c.statuses.at(-1)).toBe('offline')
    c.ready()

    expect(c.statuses.at(-1)).toBe('open')
    expect(c.onCatchUp).toHaveBeenCalledTimes(2)
  },
)

test('AC-F02-3 AC-F04-2 4401 で閉じられたら_ログインの画面へ移し_つなぎ直さない', () => {
  const c = setup()
  c.ready()

  c.last().onClosed(4401)
  vi.advanceTimersByTime(60_000)

  expect(c.onSignedOut).toHaveBeenCalledTimes(1)
  expect(c.sockets).toHaveLength(1)
})

test('自分でログアウトしている途中の 4401 では_切れた扱いにせず_失敗に備えてつなぎ直しを待つ', async () => {
  const c = setup()
  c.ready()
  c.isSigningOut.mockReturnValue(true)

  c.last().onClosed(4401)
  await vi.advanceTimersByTimeAsync(1_000)

  expect(c.onSignedOut).not.toHaveBeenCalled()
  expect(c.sockets).toHaveLength(2)
  // つなぎ直しが断られても、ログアウトの途中ならログインを確かめない（切れた扱いになるため）
  c.last().onClosed(1006)
  expect(c.isLoggedIn).not.toHaveBeenCalled()
})

describe('つなげなかったとき（HTTP で断られた・ERROR）', () => {
  test('ログインが切れていれば_つなぎ直さない', async () => {
    const c = setup()
    c.isLoggedIn.mockResolvedValue(false)

    c.last().onClosed(1006)
    await vi.advanceTimersByTimeAsync(60_000)

    expect(c.isLoggedIn).toHaveBeenCalledTimes(1)
    expect(c.sockets).toHaveLength(1)
  })

  test('ログインが続いていれば_つなぎ直す', async () => {
    const c = setup()

    c.last().onClosed(1006)
    expect(c.statuses.at(-1)).toBe('offline')
    await vi.advanceTimersByTimeAsync(1_000)

    expect(c.sockets).toHaveLength(2)
  })

  test('ERROR なら_切ってログインを確かめてから_つなぎ直す', async () => {
    const c = setup()

    c.last().onError('CSRF')
    // ERROR のあとに届く切断は、二重に数えない
    c.last().onClosed(1002)
    await vi.advanceTimersByTimeAsync(1_000)

    expect(c.sockets[0].abort).toHaveBeenCalled()
    expect(c.isLoggedIn).toHaveBeenCalledTimes(1)
    expect(c.sockets).toHaveLength(2)
  })

  test('ERROR が3回続いたら_つなぎ直しをやめて案内を出す', async () => {
    const c = setup()
    for (let i = 0; i < 3; i++) {
      c.last().onError('CSRF')
      await vi.advanceTimersByTimeAsync(8_000)
    }

    expect(c.statuses.at(-1)).toBe('halted')
    await vi.advanceTimersByTimeAsync(60_000)
    expect(c.sockets).toHaveLength(3)
  })

  test('途中でつながれば_ERROR の回数は数え直す', async () => {
    const c = setup()
    for (let i = 0; i < 2; i++) {
      c.last().onError('CSRF')
      await vi.advanceTimersByTimeAsync(8_000)
    }
    c.ready()
    c.last().onError('CSRF')
    await vi.advanceTimersByTimeAsync(8_000)

    expect(c.sockets).toHaveLength(4)
    expect(c.statuses).not.toContain('halted')
  })
})

test.each([
  { random: 0, waits: [500, 1_000, 2_000, 4_000, 4_000] },
  { random: 1, waits: [1_000, 2_000, 4_000, 8_000, 8_000] },
])(
  '待ち時間は_1・2・4・8秒の半分から全部のあいだで延び_8秒で止まる（乱数 $random）',
  async ({ random, waits }) => {
    const c = setup({ random: () => random })
    for (const [i, wait] of waits.entries()) {
      c.last().onClosed(1006)
      await vi.advanceTimersByTimeAsync(wait - 1)
      expect(c.sockets).toHaveLength(i + 1)
      await vi.advanceTimersByTimeAsync(1)
      expect(c.sockets).toHaveLength(i + 2)
    }

    // つながったら、1秒からやり直す
    c.ready()
    c.last().onClosed(1006)
    await vi.advanceTimersByTimeAsync(waits[0])
    expect(c.sockets).toHaveLength(waits.length + 2)
  },
)

test.each(['つないでいる', '待っている', 'ログインを確かめている'])(
  'やめたら_%s途中でも_そのあと何もしない',
  async (phase) => {
    const c = setup()
    if (phase !== 'つないでいる') {
      c.ready()
      c.last().onClosed(1006)
    }
    if (phase === 'ログインを確かめている') {
      vi.advanceTimersByTime(1_000)
      c.last().onClosed(1006)
    }
    const sockets = c.sockets.length
    const statuses = c.statuses.length

    c.stop()
    expect(c.sockets.at(-1)!.close).toHaveBeenCalledTimes(1)
    c.last().onConnected()
    c.last().onEvent({ type: 'ready', data: {} })
    c.last().onError('CSRF')
    c.last().onClosed(4401)
    await vi.advanceTimersByTimeAsync(60_000)

    expect(c.sockets).toHaveLength(sockets)
    expect(c.statuses).toHaveLength(statuses)
    expect(c.onSignedOut).not.toHaveBeenCalled()
  },
)
