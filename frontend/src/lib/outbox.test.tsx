import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { clearCookies, fakeApi, problem } from '../test/fakeApi'
import { useOutbox } from './outbox'

// 送信中と、失敗した投稿（docs/features.md F-30）。画面と合わせた動きは pages/ConversationScreen.test.tsx

afterEach(() => {
  vi.unstubAllGlobals()
  clearCookies()
})

test('AC-F30-4 送り直すを続けて押しても_1回だけ送り_消えた投稿を取り消しても何も起きない', async () => {
  document.cookie = 'XSRF-TOKEN=t; path=/'
  const api = fakeApi().on('POST /api/conversations/3/posts', problem(503, 'UNAVAILABLE'))
  const queryClient = new QueryClient()
  const { result } = renderHook(
    () =>
      useOutbox(
        3,
        null,
        () => {},
        () => {},
      ),
    {
      wrapper: ({ children }) => (
        <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
      ),
    },
  )
  act(() => result.current.send('はい', [], 0))
  await waitFor(() => expect(result.current.unsent([], 1)[0]?.failed).toBe(true))
  const { clientPostId } = result.current.unsent([], 1)[0]

  act(() => {
    result.current.resend(clientPostId)
    result.current.resend(clientPostId)
  })
  await waitFor(() => expect(result.current.unsent([], 1)[0]?.failed).toBe(true))
  expect(api.calls).toHaveLength(2)

  act(() => {
    result.current.cancel(clientPostId)
    result.current.cancel(clientPostId)
  })
  await waitFor(() => expect(result.current.unsent([], 1)).toEqual([]))
})
