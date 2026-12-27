import { act, screen, waitFor, within } from '@testing-library/react'
import type { UserEvent } from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { signOut } from '../lib/auth'
import { clearCookies, fakeApi, type FakeResponse } from '../test/fakeApi'
import { lastStomp, stompClients } from '../test/fakeStomp'
import { renderApp } from '../test/renderApp'

// 画面の WebSocket と、切断中の帯（docs/screens.md 3.4、docs/api.md 4.4）

const ME = { id: 7, username: 'alice', displayName: 'アリス', statusText: '', avatarUrl: null }
const OFFLINE = 'つながっていません。つなぎ直しています'

beforeEach(() => {
  clearCookies()
  document.cookie = 'XSRF-TOKEN=token-1; path=/'
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function loggedIn() {
  return fakeApi()
    .on('GET /api/me', { status: 200, body: ME })
    .on('GET /api/workspaces', {
      status: 200,
      body: [{ id: 1, name: '開発', role: 'member', generalChannelId: 3 }],
    })
    .on('GET /api/me/withdrawal', {
      status: 200,
      body: { ownedWorkspaces: [], vanishingChannels: [] },
    })
    .on('GET /api/workspaces/1/members', { status: 200, body: [] })
    .on('GET /api/workspaces/1/sidebar', {
      status: 200,
      body: { channels: [], dms: [], users: {} },
    })
}

async function openMembers() {
  const api = loggedIn()
  const app = renderApp('/w/1/members')
  await screen.findByRole('heading', { level: 1, name: /メンバー/ })
  return { api, app }
}

test('AC-F40-4 切れている間は帯を出し_つながると消える。初めてつなぐ間は出さない', async () => {
  await openMembers()
  expect(screen.queryByText(OFFLINE)).not.toBeInTheDocument()
  lastStomp().ready()
  expect(screen.queryByText(OFFLINE)).not.toBeInTheDocument()

  lastStomp().closed(1012)
  expect(screen.getByRole('status')).toHaveTextContent(OFFLINE)

  await waitFor(() => expect(stompClients).toHaveLength(2), { timeout: 2_000 })
  lastStomp().ready()
  expect(screen.queryByText(OFFLINE)).not.toBeInTheDocument()
})

test('ready と resync が届くたびに_サイドバーを読み直す', async () => {
  const { api } = await openMembers()
  const reads = () => api.calls.filter((c) => c.path === '/api/workspaces/1/sidebar').length
  await waitFor(() => expect(reads()).toBe(1))

  lastStomp().ready()
  await waitFor(() => expect(reads()).toBe(2))
  lastStomp().message('resync')
  await waitFor(() => expect(reads()).toBe(3))
})

describe('取りこぼしの確認', () => {
  const reads = (api: ReturnType<typeof loggedIn>) =>
    api.calls.filter((c) => c.path === '/api/workspaces/1/sidebar').length

  test('AC-F40-2 つながったままでも_60秒ごとに確かめる', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'], shouldAdvanceTime: true })
    try {
      const { api, app } = await openMembers()
      lastStomp().ready()
      await waitFor(() => expect(reads(api)).toBe(2))

      act(() => void vi.advanceTimersByTime(50_000))
      await act(async () => {})
      expect(reads(api)).toBe(2)
      act(() => void vi.advanceTimersByTime(10_000))
      await waitFor(() => expect(reads(api)).toBe(3))

      // 画面を閉じたら、もう確かめない
      app.unmount()
      const invalidate = vi.spyOn(app.queryClient, 'invalidateQueries')
      vi.advanceTimersByTime(60_000)
      expect(invalidate).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  test('タブが裏から表に戻ったら確かめる', async () => {
    const { api } = await openMembers()
    lastStomp().ready()
    await waitFor(() => expect(reads(api)).toBe(2))
    const visibility = vi.spyOn(document, 'visibilityState', 'get')

    visibility.mockReturnValue('hidden')
    act(() => void document.dispatchEvent(new Event('visibilitychange')))
    await act(async () => {})
    expect(reads(api)).toBe(2)

    visibility.mockReturnValue('visible')
    act(() => void document.dispatchEvent(new Event('visibilitychange')))
    await waitFor(() => expect(reads(api)).toBe(3))
  })
})

test('画面を移っても_1つの接続を使い続ける', async () => {
  const { app } = await openMembers()

  app.navigate('/settings/profile')
  await screen.findByRole('heading', { level: 1, name: 'プロフィールの設定' })

  expect(stompClients).toHaveLength(1)
  expect(lastStomp().active).toBe(true)
})

test('AC-F02-4 AC-F04-2 4401 で閉じられると_元の画面を覚えてログインの画面へ移る', async () => {
  await openMembers()
  lastStomp().ready()

  lastStomp().closed(4401)

  expect(await screen.findByRole('heading', { level: 1, name: 'ログイン' })).toBeInTheDocument()
  expect(screen.getByTestId('location')).toHaveTextContent('/login?next=%2Fw%2F1%2Fmembers')
  expect(screen.getByText(/もう一度ログインしてください/)).toBeInTheDocument()
})

describe('自分でログアウト・退会したときは_応答より先に 4401 で閉じられても_切れた案内を出さない', () => {
  test.each([
    {
      name: '自分のメニューからログアウト',
      route: 'POST /api/auth/logout',
      leave: async (user: UserEvent) => {
        await user.click(screen.getByRole('button', { name: /自分のメニュー/ }))
        await user.click(screen.getByRole('button', { name: 'ログアウト' }))
      },
      path: '/w/1/members',
      message: null,
    },
    {
      name: 'アカウントの設定からログアウト',
      route: 'POST /api/auth/logout',
      leave: async (user: UserEvent) => {
        await user.click(await screen.findByRole('button', { name: 'ログアウト' }))
      },
      path: '/settings/account',
      message: null,
    },
    {
      name: '退会',
      route: 'POST /api/me/withdrawal',
      leave: async (user: UserEvent) => {
        const section = within(await screen.findByRole('region', { name: '退会' }))
        const button = section.getByRole('button', { name: '退会する' })
        await waitFor(() => expect(button).toBeEnabled())
        await user.type(section.getByLabelText('今のパスワード'), 'correct horse')
        await user.click(button)
      },
      path: '/settings/account',
      message: '退会しました。ご利用ありがとうございました',
    },
  ])('$name', async ({ route, leave, path, message }) => {
    let respond = () => {}
    const api = loggedIn().on(route, () => {
      return new Promise<FakeResponse>((resolve) => {
        respond = () => resolve({ status: 204 })
      })
    })
    const app = renderApp(path)
    await screen.findByRole('heading', { level: 1 })
    lastStomp().ready()
    await leave(app.user)
    await waitFor(() => expect(api.calls.some((c) => `${c.method} ${c.path}` === route)).toBe(true))

    // 応答はまだ届いていない
    lastStomp().closed(4401)
    expect(screen.getByTestId('location')).toHaveTextContent(path)

    respond()
    expect(await screen.findByRole('heading', { level: 1, name: 'ログイン' })).toBeInTheDocument()
    expect(screen.getByTestId('location')).toHaveTextContent(/^\/login$/)
    expect(screen.queryByText(/もう一度ログインしてください/)).not.toBeInTheDocument()
    expect(screen.queryByRole('status')?.textContent ?? null).toBe(message)
    // ログアウトしたら、つなぎ直さない
    expect(stompClients).toHaveLength(1)
  })
})

test('ログアウトが済んで画面が替わる直前に 4401 が届いても_切れた案内を出さない', async () => {
  const { app } = await openMembers()
  lastStomp().ready()

  act(() => {
    signOut(app.queryClient, 'logout')
    lastStomp().config.onWebSocketClose?.({ code: 4401 })
  })

  expect(await screen.findByRole('heading', { level: 1, name: 'ログイン' })).toBeInTheDocument()
  expect(screen.getByTestId('location')).toHaveTextContent(/^\/login$/)
  expect(screen.queryByText(/もう一度ログインしてください/)).not.toBeInTheDocument()
})

test('ERROR が3回続いたら_再読み込みを促す', async () => {
  vi.spyOn(Math, 'random').mockReturnValue(0)
  await openMembers()

  for (let i = 1; i <= 3; i++) {
    await waitFor(() => expect(stompClients).toHaveLength(i), { timeout: 3_000 })
    lastStomp().stompError('Invalid CSRF')
  }

  await waitFor(() =>
    expect(screen.getByRole('status')).toHaveTextContent(
      'つなぎ直せませんでした。画面を再読み込みしてください',
    ),
  )
  expect(screen.getByRole('button', { name: '再読み込み' })).toBeInTheDocument()
})

test('ログインしていなければ_つながない', async () => {
  fakeApi().on('GET /api/me', { status: 401, body: { code: 'UNAUTHENTICATED' } })
  renderApp('/login')
  await screen.findByRole('heading', { level: 1, name: 'ログイン' })

  expect(stompClients).toHaveLength(0)
})
