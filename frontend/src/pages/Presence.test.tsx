import { screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { clearCookies, fakeApi, problem } from '../test/fakeApi'
import { lastStomp } from '../test/fakeStomp'
import { renderApp } from '../test/renderApp'

// オンライン状態（docs/features.md F-60、docs/screens.md 3.1・S-21・S-23・D-08）

const USERS = {
  '1': { displayName: 'アリス', avatarUrl: null, deleted: false },
  '2': { displayName: 'ボブ', avatarUrl: null, deleted: false },
}

function server() {
  const channel = {
    conversationId: 70,
    name: 'general',
    description: '',
    isPrivate: false,
    isGeneral: true,
    isMuted: false,
    hasUnread: false,
    mentionCount: 0,
    lastSeq: 0,
    memberCount: 2,
    joined: true,
  }
  return fakeApi()
    .on('GET /api/me', {
      status: 200,
      body: { id: 1, username: 'alice', displayName: 'アリス', statusText: '', avatarUrl: null },
    })
    .on('GET /api/workspaces', {
      status: 200,
      body: [{ id: 7, name: '開発', role: 'member', generalChannelId: 70, hasUnread: false }],
    })
    .on('GET /api/workspaces/7/channels', { status: 200, body: [channel] })
    .on('GET /api/workspaces/7/sidebar', {
      status: 200,
      body: {
        channels: [channel],
        dms: [
          {
            conversationId: 80,
            partnerId: 2,
            unreadCount: 0,
            lastPostAt: '2026-12-27T00:00:00Z',
            lastSeq: 1,
          },
        ],
        activityUnreadCount: 0,
        users: USERS,
      },
    })
    .on('GET /api/workspaces/7/members', {
      status: 200,
      body: [1, 2].map((id) => ({
        ...USERS[String(id) as '1' | '2'],
        id,
        username: `user${id}`,
        statusText: '',
        role: 'member',
      })),
    })
    .on('GET /api/dms/80', {
      status: 200,
      body: { conversationId: 80, workspaceId: 7, partnerId: 2, partnerLeft: false, users: USERS },
    })
    .on('GET /api/workspaces/7/presence', { status: 200, body: { userIds: [1] } })
}

const changed = (userId: number, online: boolean) =>
  lastStomp().message('presence.changed', { userId, online })
const dm = (name: string) => screen.findByRole('link', { name })
const row = async (name: string) =>
  (await screen.findByRole('button', { name })).closest<HTMLElement>('li')!

beforeEach(() => {
  clearCookies()
  localStorage.clear()
  document.cookie = 'XSRF-TOKEN=t; path=/'
})
afterEach(() => vi.unstubAllGlobals())

test('AC-F60-1 AC-F60-2 AC-F14-1 メンバー一覧とサイドバーに_形と文字でも分かる印が出て_知らせで変わる', async () => {
  server()
  renderApp('/w/7/members')

  expect(within(await row('アリス')).getByText('オンライン')).toBeInTheDocument()
  expect(within(await row('ボブ')).getByText('オフライン')).toBeInTheDocument()
  expect(await dm('オフライン ボブ')).toBeInTheDocument()

  lastStomp().connected()
  changed(2, true)
  expect(await dm('オンライン ボブ')).toBeInTheDocument()
  expect(within(await row('ボブ')).getByText('オンライン')).toBeInTheDocument()

  changed(2, true)
  changed(2, false)
  expect(await dm('オフライン ボブ')).toBeInTheDocument()
})

test('AC-F60-1 DM の見出しと_人の紹介にも出る', async () => {
  server()
  const { user } = renderApp('/w/7/d/80')
  const title = await screen.findByRole('heading', { level: 1, name: 'ボブ' })
  const header = title.closest('header')!
  expect(await within(header).findByText('オフライン')).toBeInTheDocument()

  await user.click(within(title).getByRole('button'))
  const dialog = await screen.findByRole('dialog', { name: 'ボブ' })
  expect(await within(dialog).findByText('オフライン')).toBeInTheDocument()
  lastStomp().connected()
  changed(2, true)
  expect(await within(dialog).findByText('オンライン')).toBeInTheDocument()
})

test('相手がいなくなった DM の見出しには_印を出さない', async () => {
  const api = server()
  api.on('GET /api/dms/80', {
    status: 200,
    body: { conversationId: 80, workspaceId: 7, partnerId: 2, partnerLeft: true, users: USERS },
  })
  renderApp('/w/7/d/80')

  expect(await dm('オフライン ボブ')).toBeInTheDocument()
  const head = (await screen.findByRole('heading', { level: 1, name: 'ボブ' })).closest('header')!
  expect(within(head).queryByText('オフライン')).toBeNull()
})

test('AC-F60-3 取りこぼしの確認で取り直す', async () => {
  const api = server()
  renderApp('/w/7/members')
  expect(await dm('オフライン ボブ')).toBeInTheDocument()
  api.on('GET /api/workspaces/7/presence', { status: 200, body: { userIds: [1, 2] } })

  lastStomp().ready()

  expect(await dm('オンライン ボブ')).toBeInTheDocument()
})

test('取り直している途中に変わったら_古い答えで上書きしない', async () => {
  const api = server()
  let answer: (ids: number[]) => void = () => {}
  api.on(
    'GET /api/workspaces/7/presence',
    () =>
      new Promise((resolve) => {
        answer = (userIds) => resolve({ status: 200, body: { userIds } })
      }),
  )
  renderApp('/w/7/members')
  await row('ボブ')
  lastStomp().connected()
  const asked = () => api.calls.filter((c) => c.path.endsWith('/presence')).length
  await waitFor(() => expect(asked()).toBe(1))

  const old = answer
  changed(2, true)
  await waitFor(() => expect(asked()).toBe(2))
  old([1])
  answer([1, 2])

  expect(await dm('オンライン ボブ')).toBeInTheDocument()
})

test('読めなければ_印を出さず_ほかの表示は使える', async () => {
  server().on('GET /api/workspaces/7/presence', problem(500, 'INTERNAL_ERROR'))
  renderApp('/w/7/members')

  expect(await dm('ボブ')).toBeInTheDocument()
  expect(screen.queryByText('オフライン')).toBeNull()
})
