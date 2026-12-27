import { screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { Post } from '../lib/api/client'
import { clearCookies, fakeApi, problem } from '../test/fakeApi'
import { lastStomp } from '../test/fakeStomp'
import { renderApp } from '../test/renderApp'

// S-24 メンションと返信、サイドバーの数、D-03 のミュート（docs/features.md F-51・F-53・F-54・F-55）

const USERS = {
  '1': { displayName: 'アリス', avatarUrl: null, deleted: false },
  '2': { displayName: 'ボブ', avatarUrl: null, deleted: false },
}

function item(kind: 'mention' | 'reply', isUnread: boolean, id: number, over: Partial<Post> = {}) {
  return {
    kind,
    isUnread,
    post: {
      id,
      conversationId: 71,
      parentId: null,
      authorId: 2,
      seq: id,
      changeSeq: id,
      body: `${id}番の本文`,
      mentions: [],
      attachments: [],
      reactions: [],
      replyCount: 0,
      lastReplyAt: null,
      createdAt: '2026-12-18T01:20:00Z',
      editedAt: null,
      deletedAt: null,
      ...over,
    },
  }
}

const listed = (items: ReturnType<typeof item>[], hasMore = false) => ({
  status: 200,
  body: { items, users: USERS, hasMore },
})

function sidebar({ activity = 0, mention = 0, muted = false, unread = false } = {}) {
  const channel = (conversationId: number, name: string) => ({
    conversationId,
    name,
    isPrivate: false,
    isGeneral: conversationId === 70,
    isMuted: false,
    hasUnread: false,
    mentionCount: 0,
    lastSeq: 0,
  })
  return {
    status: 200,
    body: {
      channels: [
        channel(70, 'general'),
        { ...channel(71, 'dev'), isMuted: muted, hasUnread: unread, mentionCount: mention },
      ],
      dms: [
        {
          conversationId: 80,
          partnerId: 2,
          unreadCount: 2,
          lastPostAt: '2026-12-18T00:00:00Z',
          lastSeq: 1,
        },
      ],
      activityUnreadCount: activity,
      users: USERS,
    },
  }
}

const channelRow = (conversationId: number, name: string, joined = true) => ({
  conversationId,
  name,
  description: '',
  isPrivate: false,
  isGeneral: conversationId === 70,
  memberCount: 2,
  joined,
})

function server(items = sidebar()) {
  return fakeApi()
    .on('GET /api/me', {
      status: 200,
      body: { id: 1, username: 'alice', displayName: 'アリス', statusText: '', avatarUrl: null },
    })
    .on('GET /api/workspaces', {
      status: 200,
      body: [
        { id: 7, name: '開発', role: 'member', generalChannelId: 70, hasUnread: false },
        { id: 8, name: '営業', role: 'member', generalChannelId: 90, hasUnread: false },
      ],
    })
    .on('GET /api/workspaces/7/channels', {
      status: 200,
      body: [channelRow(70, 'general'), channelRow(71, 'dev')],
    })
    .on('GET /api/workspaces/7/sidebar', items)
}

const link = (name: string | RegExp) => screen.findByRole('link', { name })
const list = () => screen.findByRole('list', { name: 'メンションと返信' })
const switcher = () => screen.findByRole('button', { name: /ワークスペースの切替/ })
const activityChanged = (workspaceId: number, activityUnreadCount: number, mentionCount = 0) =>
  lastStomp().message('activity.changed', {
    workspaceId,
    conversationId: 71,
    mentionCount,
    activityUnreadCount,
  })

beforeEach(() => {
  clearCookies()
  localStorage.clear()
  document.cookie = 'XSRF-TOKEN=t; path=/'
})
afterEach(() => vi.unstubAllGlobals())

test('AC-F51-1 AC-F51-2 メンションの数が_ふつうの未読と見分けられる形で_チャンネル・一覧・タブに出て_届いた知らせで変わる', async () => {
  server(sidebar({ activity: 100, mention: 1, unread: true }))
  renderApp('/w/7/c/70')

  expect(await link(/^# dev（未読あり）.*メンション 1件$/)).toBeInTheDocument()
  expect(await link(/メンションと返信.*未読 99\+件$/)).toBeInTheDocument()
  await waitFor(() => expect(document.title).toMatch(/^\(99\+\) /))

  lastStomp().connected()
  activityChanged(7, 3, 2)
  expect(await link(/メンション 2件$/)).toBeInTheDocument()
  expect(await link(/メンションと返信.*未読 3件$/)).toBeInTheDocument()
  // DM の未読 2件と合わせる
  await waitFor(() => expect(document.title).toMatch(/^\(5\) /))

  activityChanged(7, 0)
  expect(await link(/メンションと返信$/)).toBeInTheDocument()
  expect(await link('# dev（未読あり）')).toBeInTheDocument()
})

test('AC-F54-1 新しい順に_種類・未読・場所・人・時刻・本文が出て_選ぶと元の投稿が開く', async () => {
  const api = server().on(
    'GET /api/workspaces/7/activity',
    listed([
      item('mention', true, 500),
      item('reply', false, 400, { conversationId: 80, parentId: 300 }),
    ]),
  )
  const { user } = renderApp('/w/7/c/70')
  await user.click(await link(/メンションと返信/))

  await waitFor(() =>
    expect(screen.getByRole('heading', { level: 1, name: 'メンションと返信' })).toHaveFocus(),
  )
  expect(document.title).toContain('メンションと返信 | 開発 | Slack風チャット')
  const items = within(await list()).getAllByRole('link')
  expect(items.map((e) => e.getAttribute('href'))).toEqual([
    '/w/7/c/71?post=500',
    '/w/7/d/80?thread=300&post=400',
  ])
  expect(items[0]).toHaveTextContent('未読')
  expect(items[0]).toHaveTextContent('メンション・# dev・ボブ・12月18日 10:20')
  expect(items[0]).toHaveTextContent('500番の本文')
  expect(items[1]).not.toHaveTextContent('未読')
  expect(items[1]).toHaveTextContent('返信・DM：ボブ・ボブ・12月18日 10:20')
  expect(api.calls.filter((c) => c.method !== 'GET')).toEqual([])
})

test('AC-F54-1 20件より多ければ_続きを読める', async () => {
  server()
    .on('GET /api/workspaces/7/activity', listed([item('mention', true, 500)], true))
    .on('GET /api/workspaces/7/activity?olderThan=500', listed([item('reply', true, 400)]))
  const { user } = renderApp('/w/7/activity')

  await user.click(await screen.findByRole('button', { name: 'もっと見る' }))

  await waitFor(async () => expect(within(await list()).getAllByRole('link')).toHaveLength(2))
  expect(screen.queryByRole('button', { name: 'もっと見る' })).toBeNull()
})

test('AC-F54-1 開いている間に届くと_一覧に足され_ほかのワークスペースの分では取り直さない', async () => {
  const api = server().on('GET /api/workspaces/7/activity', listed([]))
  renderApp('/w/7/activity')
  expect(
    await screen.findByText('自分へのメンションと、参加したスレッドへの返信が、ここに出ます'),
  ).toBeInTheDocument()
  lastStomp().connected()
  const gets = () => api.calls.filter((c) => c.path === '/api/workspaces/7/activity').length

  activityChanged(8, 1)
  api.on('GET /api/workspaces/7/activity', listed([item('mention', true, 500)]))
  expect(gets()).toBe(1)
  activityChanged(7, 1, 1)

  expect(within(await list()).getAllByRole('link')).toHaveLength(1)
})

test('一覧を読めなければ_理由とやり直しを出す', async () => {
  const api = server().on('GET /api/workspaces/7/activity', problem(500, 'INTERNAL_ERROR'))
  const { user } = renderApp('/w/7/activity')

  expect(await screen.findByRole('alert')).toBeInTheDocument()
  api.on('GET /api/workspaces/7/activity', listed([item('mention', true, 500)]))
  await user.click(screen.getByRole('button', { name: 'もう一度試す' }))

  expect(await list()).toBeInTheDocument()
})

test('参加していないワークスペースの一覧は_見つかりません', async () => {
  server()
  renderApp('/w/99/activity')
  expect(await screen.findByRole('heading', { name: /見つかりません/ })).toBeInTheDocument()
})

test('AC-F13-2 AC-F55-2 開いていないワークスペースで知らされると_切替の一覧に印が付き_なくなると取り直す', async () => {
  const api = server()
  const { user } = renderApp('/w/7/c/70')
  await link(/# dev/)
  lastStomp().connected()
  activityChanged(8, 1)

  await user.click(await switcher())
  expect(await link('営業（未読あり）')).toBeInTheDocument()
  expect(api.calls.some((c) => c.path.startsWith('/api/workspaces/8/'))).toBe(false)
  // 開いているワークスペースの数は変えない
  expect(await link(/メンションと返信$/)).toBeInTheDocument()

  // もう印が付いていれば、投稿が届いても聞き直さない
  const asked = () => api.calls.filter((c) => c.path === '/api/workspaces').length
  const before = asked()
  const { post } = item('mention', true, 500, { conversationId: 90 })
  lastStomp().message('post.changed', {
    workspaceId: 8,
    conversationId: 90,
    changeSeq: 500,
    post,
    users: USERS,
  })
  await new Promise((resolve) => setTimeout(resolve, 50))
  expect(asked()).toBe(before)

  activityChanged(8, 0)
  expect(await link('営業')).toBeInTheDocument()
})

test('AC-F55-1 AC-F55-2 ミュート中は_未読があっても印を付けず_メンションの数は出す', async () => {
  const items = sidebar({ muted: true, unread: true, mention: 1 })
  items.body.dms = []
  server(items)
  const { user } = renderApp('/w/7/c/70')

  expect(await link(/^# dev（ミュート中）.*メンション 1件$/)).toBeInTheDocument()
  await user.click(await switcher())
  expect(await link('開発')).toBeInTheDocument()
})

test.each([
  ['ミュートする', false, '今は通知しています'],
  ['ミュートを解除する', true, '今はミュート中です'],
])(
  'AC-F55-1 AC-F55-3 詳細の「%s」で切り替わり_サイドバーにもすぐ出る',
  async (name, muted, text) => {
    const api = server(sidebar({ muted }))
    api.on('PUT /api/channels/71/mute', () => {
      api.on('GET /api/workspaces/7/sidebar', sidebar({ muted: !muted }))
      return { status: 204 }
    })
    const { user } = renderApp('/w/7/c/71')
    await user.click(await screen.findByRole('button', { name: /# dev/ }))
    const dialog = await screen.findByRole('dialog', { name: 'チャンネルの詳細' })
    expect(await within(dialog).findByText(new RegExp(text))).toBeInTheDocument()

    await user.click(within(dialog).getByRole('button', { name }))

    await waitFor(() => expect(within(dialog).queryByRole('button', { name })).toBeNull())
    expect(api.calls.find((c) => c.method === 'PUT')?.body).toEqual({ isMuted: !muted })
    // 押したボタンは残り、フォーカスも残る
    expect(within(dialog).getByRole('button', { name: /ミュート/ })).toHaveFocus()
  },
)

test('AC-F55-1 参加している_generalもミュートでき_失敗したら理由を出す', async () => {
  server().on('PUT /api/channels/70/mute', problem(404, 'NOT_FOUND'))
  const { user } = renderApp('/w/7/c/70')
  await user.click(await screen.findByRole('button', { name: /# general/ }))
  const dialog = await screen.findByRole('dialog', { name: 'チャンネルの詳細' })

  await user.click(await within(dialog).findByRole('button', { name: 'ミュートする' }))

  expect(await within(dialog).findByText('このチャンネルはもうありません')).toBeInTheDocument()
})

test('AC-F55-3 別の端末で切り替えると_この画面にも出る', async () => {
  const api = server()
  renderApp('/w/7/c/70')
  await link('# dev')
  lastStomp().connected()
  api.on('GET /api/workspaces/7/sidebar', sidebar({ muted: true }))

  lastStomp().message('conversation.changed', { workspaceId: 7, conversationId: 71 })

  expect(await link('# dev（ミュート中）')).toBeInTheDocument()
})
