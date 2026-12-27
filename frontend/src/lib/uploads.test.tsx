import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { clearCookies, fakeApi } from '../test/fakeApi'
import { fakeUploads } from '../test/fakeUpload'
import { useUploads } from './uploads'

// 添付を送る操作のうち、画面のテストで起こしにくい、待っている間の取り消し（docs/features.md F-35）

const measuring = vi.hoisted(() => ({ measure: vi.fn<() => Promise<null>>() }))
vi.mock('./measure', () => measuring)

const file = new File(['abc'], 'a.png', { type: 'image/png' })

beforeEach(() => {
  clearCookies()
  document.cookie = 'XSRF-TOKEN=t; path=/'
  measuring.measure.mockResolvedValue(null)
})
afterEach(() => vi.unstubAllGlobals())

test('大きさを測る間に取り消すと_送る先を発行しない', async () => {
  const api = fakeApi()
  let measured: (size: null) => void = () => {}
  measuring.measure.mockReturnValue(new Promise((resolve) => (measured = resolve)))
  const { result } = renderHook(() => useUploads(70))
  act(() => result.current.add([file]))

  act(() => result.current.remove(1))
  await act(async () => measured(null))

  expect(result.current.items).toEqual([])
  expect(api.calls).toEqual([])
  // もうないものを取り消しても、何も起きない
  act(() => result.current.remove(1))
  expect(api.calls).toEqual([])
})

test('発行を待つ間に取り消すと_発行されたものを消し_ファイルは送らない', async () => {
  let issued = () => {}
  const api = fakeApi()
    .on('POST /api/conversations/70/attachments', async () => {
      await new Promise<void>((resolve) => (issued = resolve))
      return { status: 201, body: { id: 5, uploadUrl: 'http://s3.example/5' } }
    })
    // 消せなくても、画面には何も出さない
    .on('DELETE /api/attachments/5', { status: 503 })
  const uploads = fakeUploads()
  const { result } = renderHook(() => useUploads(70))
  act(() => result.current.add([file]))
  await waitFor(() => expect(api.calls).toHaveLength(1))
  // 測れなかった大きさは、分からないものとして送る
  expect(api.calls[0].body).toMatchObject({ width: null, height: null })

  act(() => result.current.remove(1))
  await act(async () => issued())

  await waitFor(() => expect(api.calls.at(-1)?.method).toBe('DELETE'))
  expect(uploads).toHaveLength(0)
  expect(result.current).toMatchObject({ items: [], errors: [], isBlocked: false })
})
