import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { clearCookies, fakeApi } from '../../test/fakeApi'
import { lastStomp } from '../../test/fakeStomp'
import { openStomp } from './stomp'

// STOMP の部品の使い方（docs/api.md 4.1）。@stomp/stompjs は偽物（src/test/fakeStomp.ts）

class FakeWebSocket extends EventTarget {
  readonly url: string
  constructor(url: string) {
    super()
    this.url = url
  }
}

beforeEach(() => {
  clearCookies()
  vi.useFakeTimers()
  vi.stubGlobal('WebSocket', FakeWebSocket)
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

function open() {
  const handlers = {
    onConnected: vi.fn<() => void>(),
    onEvent: vi.fn<(event: unknown) => void>(),
    onError: vi.fn<(message: string) => void>(),
    onClosed: vi.fn<(code: number) => void>(),
  }
  const socket = openStomp(handlers)
  const stomp = lastStomp()
  return { handlers, socket, stomp }
}

test('この画面と同じ場所の /ws につなぎ_CONNECT に Cookie の CSRF の値を入れる', async () => {
  document.cookie = 'XSRF-TOKEN=token-1; path=/'
  const { stomp } = open()

  await stomp.config.beforeConnect?.(stomp as never)

  expect(stomp.connectHeaders).toEqual({ 'X-XSRF-TOKEN': 'token-1' })
  expect(stomp.active).toBe(true)
  const ws = stomp.config.webSocketFactory?.() as unknown as FakeWebSocket
  expect(ws.url).toBe('ws://localhost:3000/ws')
  // つなぎ直しは connection.ts が決める。心拍は10秒ごとに Web Worker で送る（裏のタブで遅れないように）
  expect(stomp.config).toMatchObject({
    reconnectDelay: 0,
    heartbeatIncoming: 10_000,
    heartbeatOutgoing: 10_000,
    heartbeatStrategy: 'worker',
  })
})

test('CSRF の値を取れなくても_止まらずにつなぎに行く', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>(() => Promise.reject(new TypeError('offline'))),
  )
  const { stomp } = open()

  await expect(stomp.config.beforeConnect?.(stomp as never)).resolves.toBeUndefined()

  expect(stomp.connectHeaders).toEqual({ 'X-XSRF-TOKEN': '' })
})

test('つながったら本人宛ての受け口だけを購読し_届いた知らせを渡す', () => {
  fakeApi()
  const { handlers, stomp } = open()

  stomp.connected()
  stomp.message('post.changed', { changeSeq: 1 })

  expect(stomp.destination).toBe('/user/queue/events')
  expect(handlers.onConnected).toHaveBeenCalledTimes(1)
  expect(handlers.onEvent).toHaveBeenCalledWith({ type: 'post.changed', data: { changeSeq: 1 } })
})

test('ERROR と切断を渡し_切断は1度だけ渡す', () => {
  const { handlers, stomp } = open()

  stomp.stompError('Invalid CSRF')
  stomp.closed(1012)
  stomp.closed(1006)

  expect(handlers.onError).toHaveBeenCalledWith('Invalid CSRF')
  expect(handlers.onClosed.mock.calls).toEqual([[1012]])
})

test('20秒何も届かなければ_捨てて切断とみなす。心拍だけでも届いていれば切らない', () => {
  const { handlers, stomp } = open()
  const ws = stomp.config.webSocketFactory?.() as unknown as FakeWebSocket
  stomp.connected()

  for (let i = 0; i < 6; i++) {
    vi.advanceTimersByTime(10_000)
    ws.dispatchEvent(new MessageEvent('message', { data: '\n' }))
  }
  expect(handlers.onClosed).not.toHaveBeenCalled()

  vi.advanceTimersByTime(19_000)
  expect(handlers.onClosed).not.toHaveBeenCalled()
  vi.advanceTimersByTime(1_000)
  expect(handlers.onClosed).toHaveBeenCalledTimes(1)
  expect(stomp.forced).toBe(true)
})

test('自分でやめるときは切断を渡さず_見張りも止める', () => {
  const { handlers, socket, stomp } = open()
  const ws = stomp.config.webSocketFactory?.() as unknown as FakeWebSocket
  stomp.connected()

  socket.close()
  stomp.closed(1000)
  ws.dispatchEvent(new MessageEvent('message', { data: '\n' }))
  vi.advanceTimersByTime(60_000)

  expect(stomp.active).toBe(false)
  expect(stomp.forced).toBe(false)
  expect(handlers.onClosed).not.toHaveBeenCalled()

  const aborted = open()
  aborted.socket.abort()
  expect(aborted.stomp.forced).toBe(true)
})
