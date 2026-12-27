import { act, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { signOut } from '../lib/auth'
import { clearCookies, fakeApi, problem } from '../test/fakeApi'
import { lastStomp } from '../test/fakeStomp'
import { renderApp } from '../test/renderApp'

// 下書きの自動保存（docs/features.md F-42）

const ALICE = { id: 1, username: 'alice', displayName: 'アリス', statusText: '', avatarUrl: null }
const BOB = { ...ALICE, id: 2, username: 'bob', displayName: 'ボブ' }
const channel = (conversationId: number, name: string) => ({
  conversationId,
  name,
  description: '',
  isPrivate: false,
  isGeneral: name === 'general',
  isMuted: false,
  lastSeq: 0,
  memberCount: 2,
  joined: true,
})
const GENERAL = channel(70, 'general')
const DESIGN = channel(71, 'design')

function server() {
  return fakeApi()
    .on('GET /api/me', { status: 200, body: ALICE })
    .on('GET /api/workspaces', {
      status: 200,
      body: [{ id: 7, name: '開発', role: 'member', generalChannelId: 70 }],
    })
    .on('GET /api/workspaces/7/channels', { status: 200, body: [GENERAL, DESIGN] })
    .on('GET /api/workspaces/7/sidebar', {
      status: 200,
      body: { channels: [GENERAL, DESIGN], dms: [], users: {} },
    })
    .on('GET /api/dms/72', {
      status: 200,
      body: {
        conversationId: 72,
        workspaceId: 7,
        partnerId: 2,
        partnerLeft: false,
        users: { '2': { displayName: 'ボブ', avatarUrl: null, deleted: false } },
      },
    })
}

const input = () => screen.findByRole('textbox', { name: 'メッセージを入力' })
const open = (path: string) => ({ ...renderApp(path) })

beforeEach(() => {
  clearCookies()
  localStorage.clear()
  document.cookie = 'XSRF-TOKEN=t; path=/'
})
afterEach(() => vi.unstubAllGlobals())

test('AC-F42-1 ほかの場所へ移って戻っても_開き直しても残り_場所ごとに分かれる', async () => {
  server()
  const app = open('/w/7/c/71')
  await app.user.type(await input(), 'デザインの話{Shift>}{Enter}{/Shift}つづき')

  app.navigate('/w/7/d/72')
  await screen.findByRole('heading', { level: 1, name: 'ボブ' })
  expect(await input()).toHaveValue('')
  await app.user.type(await input(), 'ボブへ')

  app.navigate('/w/7/c/71')
  await screen.findByRole('heading', { level: 1, name: '# design' })
  expect(await input()).toHaveValue('デザインの話\nつづき')

  app.unmount()
  open('/w/7/d/72')
  expect(await input()).toHaveValue('ボブへ')
})

test('AC-F42-2 送ると消える', async () => {
  server()
  const app = open('/w/7/c/70')
  await app.user.type(await input(), 'こんにちは{Enter}')

  app.unmount()
  open('/w/7/c/70')
  expect(await input()).toHaveValue('')
})

describe('ログイン', () => {
  async function draftThen(reason: 'logout' | 'expired', next: typeof ALICE) {
    const api = server()
    const app = open('/w/7/c/70')
    await app.user.type(await input(), 'かきかけ')

    act(() => signOut(app.queryClient, reason))
    await screen.findByRole('heading', { level: 1, name: 'ログイン' })
    api.on('POST /api/auth/login', { status: 200, body: next })
    api.on('GET /api/me', { status: 200, body: next })
    await app.user.type(screen.getByLabelText('ユーザーID'), next.username)
    await app.user.type(screen.getByLabelText('パスワード'), 'correct horse')
    await app.user.click(screen.getByRole('button', { name: 'ログイン' }))
    await screen.findByRole('heading', { level: 1, name: '# general' })
    return Object.keys(localStorage).filter((key) => key.includes('draft'))
  }

  test('AC-F42-3 ログアウトすると消える', async () => {
    expect(await draftThen('logout', ALICE)).toEqual([])
    expect(await input()).toHaveValue('')
  })

  test('AC-F42-4 期限が切れても_同じ人がログインし直すと残っている', async () => {
    await draftThen('expired', ALICE)
    expect(await input()).toHaveValue('かきかけ')
  })

  test('AC-F42-4 期限が切れたあとに_別の人がログインすると消える', async () => {
    expect(await draftThen('expired', BOB)).toEqual([])
    expect(await input()).toHaveValue('')
  })
})

describe('AC-F42-5 見られなくなった場所の下書きは消える', () => {
  async function drafted() {
    const api = server()
    const app = open('/w/7/c/71')
    await app.user.type(await input(), 'かきかけ')
    const drafts = () => Object.keys(localStorage).filter((key) => key.includes('draft'))
    expect(drafts()).toHaveLength(1)
    return { api, app, drafts }
  }

  test('チャンネルから外された・チャンネルが消えた', async () => {
    const { api, drafts } = await drafted()
    api.on('GET /api/workspaces/7/sidebar', {
      status: 200,
      body: { channels: [GENERAL], dms: [], users: {} },
    })
    lastStomp().ready()
    await waitFor(() => expect(drafts()).toEqual([]))
  })

  test('開いている間に_キックされた', async () => {
    const { api, drafts } = await drafted()
    api.on('GET /api/workspaces/7/sidebar', problem(404, 'NOT_FOUND'))
    lastStomp().ready()
    await waitFor(() => expect(drafts()).toEqual([]))
  })

  test('閉じている間に_キックされた', async () => {
    const { api, app, drafts } = await drafted()
    app.unmount()
    api.on('GET /api/workspaces', { status: 200, body: [] })
    open('/')
    await waitFor(() => expect(drafts()).toEqual([]))
  })

  test('サーバーにつながらないだけなら_残す', async () => {
    const { api, drafts } = await drafted()
    const reads = () => api.calls.filter((c) => c.path === '/api/workspaces/7/sidebar').length
    api.on('GET /api/workspaces/7/sidebar', problem(503, 'UNAVAILABLE'))
    const before = reads()
    lastStomp().ready()
    await waitFor(() => expect(reads()).toBeGreaterThan(before))
    await act(async () => {})
    expect(drafts()).toHaveLength(1)
  })
})
