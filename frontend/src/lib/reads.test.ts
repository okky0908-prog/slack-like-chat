import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { createReader, throttle } from './reads'

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

function reader() {
  const send = vi.fn<(seq: number) => Promise<unknown>>(() => Promise.resolve())
  const created = createReader(send)
  created.start(10)
  return { send, reader: created }
}

test('N-20 表示した位置を_1秒ごとにまとめて送る', () => {
  const { send, reader: r } = reader()
  r.see(11)
  r.see(13)
  r.see(12)
  vi.advanceTimersByTime(999)
  expect(send).not.toHaveBeenCalled()
  vi.advanceTimersByTime(1)
  expect(send.mock.calls).toEqual([[13]])

  vi.advanceTimersByTime(5000)
  expect(send).toHaveBeenCalledTimes(1)
  r.see(14)
  vi.advanceTimersByTime(1000)
  expect(send.mock.calls).toEqual([[13], [14]])
})

test('もう読んだ位置は送らない', () => {
  const { send, reader: r } = reader()
  r.see(10)
  vi.advanceTimersByTime(2000)
  expect(send).not.toHaveBeenCalled()
})

test('閉じるときは_待たずに送る', () => {
  const { send, reader: r } = reader()
  r.see(11)
  r.flush()
  expect(send.mock.calls).toEqual([[11]])
  vi.advanceTimersByTime(2000)
  expect(send).toHaveBeenCalledTimes(1)
})

test('送れなかった位置は_次の確かめで送り直す', async () => {
  const { send, reader: r } = reader()
  send.mockRejectedValueOnce(new Error('切れている'))
  r.see(11)
  await vi.advanceTimersByTimeAsync(1000)
  r.retry()
  await vi.advanceTimersByTimeAsync(1000)
  expect(send.mock.calls).toEqual([[11], [11]])
  r.retry()
  await vi.advanceTimersByTimeAsync(1000)
  expect(send).toHaveBeenCalledTimes(2)
})

test('AC-F52-4 止めたら_送っている途中のものを待ち_そのあとは送らない_再開すると送る', async () => {
  const { send, reader: r } = reader()
  let finish = () => {}
  send.mockReturnValueOnce(new Promise<void>((resolve) => (finish = resolve)))
  r.see(11)
  await vi.advanceTimersByTimeAsync(1000)
  r.see(12)
  const stopped = vi.fn<() => void>()
  void r.pause().then(stopped)
  await vi.advanceTimersByTimeAsync(3000)
  expect(stopped).not.toHaveBeenCalled()
  finish()
  await vi.advanceTimersByTimeAsync(0)
  expect(stopped).toHaveBeenCalled()
  expect(r.isPaused()).toBe(true)
  r.see(13)
  r.flush()
  await vi.advanceTimersByTimeAsync(3000)
  expect(send.mock.calls).toEqual([[11]])

  r.resume()
  await vi.advanceTimersByTimeAsync(1000)
  expect(send.mock.calls).toEqual([[11], [13]])
})

test('取り直しは_すぐに1回と_1秒ごとに1回まで', () => {
  const run = vi.fn<() => void>()
  const refresh = throttle(run)
  refresh()
  refresh()
  refresh()
  expect(run).toHaveBeenCalledTimes(1)
  vi.advanceTimersByTime(1000)
  expect(run).toHaveBeenCalledTimes(2)
  vi.advanceTimersByTime(5000)
  expect(run).toHaveBeenCalledTimes(2)
  refresh()
  expect(run).toHaveBeenCalledTimes(3)
})
