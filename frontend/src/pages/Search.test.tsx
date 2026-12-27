import { screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { Post } from '../lib/api/client'
import { clearCookies, fakeApi, problem } from '../test/fakeApi'
import { renderApp } from '../test/renderApp'

// S-25 検索（docs/screens.md S-25、docs/features.md F-38・F-43）

const USERS = {
  '1': { displayName: 'アリス', avatarUrl: null, deleted: false },
  '2': { displayName: 'ボブ', avatarUrl: null, deleted: false },
}

function post(id: number, overrides: Partial<Post> = {}): Post {
  return {
    id,
    conversationId: 70,
    parentId: null,
    authorId: 2,
    seq: id,
    changeSeq: id,
    body: `${id}番の見積もり`,
    mentions: [],
    attachments: [],
    reactions: [],
    replyCount: 0,
    lastReplyAt: null,
    createdAt: '2026-12-18T01:20:00Z',
    editedAt: null,
    deletedAt: null,
    ...overrides,
  }
}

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

const found = (posts: Post[], total = posts.length, hasMore = false) => ({
  status: 200,
  body: { total, posts, users: USERS, hasMore },
})

function server() {
  const channels = [channel(70, 'general'), channel(71, '企画')]
  const members = [1, 2].map((id) => ({
    ...USERS[String(id) as '1' | '2'],
    id,
    username: `user${id}`,
    statusText: '',
    role: id === 1 ? 'owner' : 'member',
  }))
  return fakeApi()
    .on('GET /api/me', {
      status: 200,
      body: { id: 1, username: 'alice', displayName: 'アリス', statusText: '', avatarUrl: null },
    })
    .on('GET /api/workspaces', {
      status: 200,
      body: [{ id: 7, name: '開発', role: 'owner', generalChannelId: 70 }],
    })
    .on('GET /api/workspaces/7/channels', { status: 200, body: channels })
    .on('GET /api/workspaces/7/members', { status: 200, body: members })
    .on('GET /api/workspaces/7/sidebar', {
      status: 200,
      body: {
        channels,
        dms: [{ conversationId: 80, partnerId: 2, lastPostAt: '2026-12-18T00:00:00Z', lastSeq: 1 }],
        users: USERS,
      },
    })
}

const results = () => screen.findByRole('list', { name: '検索の結果' })
const searches = (api: ReturnType<typeof server>) =>
  api.calls.filter((c) => c.path.includes('/search')).map((c) => c.path)
const location = () => screen.getByTestId('location').textContent

beforeEach(() => {
  clearCookies()
  localStorage.clear()
  document.cookie = 'XSRF-TOKEN=t; path=/'
})
afterEach(() => vi.unstubAllGlobals())

test('チャンネルの見出しから開け_初めは何も探さず_見出しへフォーカスが移る', async () => {
  const api = server()
  const { user } = renderApp('/w/7/c/70')

  await user.click(await screen.findByRole('link', { name: '検索' }))

  await waitFor(() => expect(screen.getByRole('heading', { level: 1, name: '検索' })).toHaveFocus())
  expect(screen.getByText('本文の言葉で探せます')).toBeInTheDocument()
  expect(searches(api)).toEqual([])
})

test('AC-F38-1 AC-F38-4 言葉で探すと_件数と_場所・人・日時・一致した語が出て_選ぶとその投稿が開く', async () => {
  const api = server().on(
    'GET /api/workspaces/7/search?q=%E8%A6%8B%E7%A9%8D',
    found([
      post(500, { conversationId: 80 }),
      post(400, { conversationId: 71, parentId: 300 }),
      post(200),
    ]),
  )
  const { user } = renderApp('/w/7/search')

  await user.type(await screen.findByRole('searchbox', { name: '探す言葉' }), ' 見積 {Enter}')

  const items = within(await results()).getAllByRole('listitem')
  expect(screen.getByRole('status')).toHaveTextContent('3件')
  expect(location()).toBe('/w/7/search?q=%E8%A6%8B%E7%A9%8D')
  expect(items.map((e) => within(e).getByRole('link').getAttribute('href'))).toEqual([
    '/w/7/d/80?post=500',
    '/w/7/c/71?thread=300&post=400',
    '/w/7/c/70?post=200',
  ])
  expect(items[0]).toHaveTextContent('DM：ボブ・ボブ・12月18日 10:20')
  expect(items[1]).toHaveTextContent('# 企画・ボブ・12月18日 10:20・返信')
  expect(within(items[2]).getByText('見積').tagName).toBe('MARK')
  expect(searches(api)).toHaveLength(1)
})

test('AC-F43-1 AC-F43-2 人・場所・日付で絞り込め_言葉がなくても探せて_条件を消せる', async () => {
  const query =
    'from=2&in=71&after=2026-11-30T15%3A00%3A00.000Z&before=2026-12-18T15%3A00%3A00.000Z'
  const api = server().on(`GET /api/workspaces/7/search?${query}`, found([post(400)]))
  const { user } = renderApp('/w/7/search')

  await screen.findByRole('option', { name: 'ボブ' })
  await user.selectOptions(screen.getByRole('combobox', { name: '投稿した人' }), 'ボブ')
  await user.selectOptions(screen.getByRole('combobox', { name: '場所' }), '# 企画')
  await user.type(screen.getByLabelText('始まりの日'), '2026-12-01')
  await user.type(screen.getByLabelText('終わりの日'), '2026-12-18')
  await user.click(screen.getByRole('button', { name: '検索' }))

  expect(await results()).toBeInTheDocument()
  expect(location()).toBe('/w/7/search?from=2&in=71&after=2026-12-01&before=2026-12-18')
  expect(searches(api)).toEqual([`/api/workspaces/7/search?${query}`])

  await user.click(screen.getByRole('link', { name: '条件を消す' }))
  expect(location()).toBe('/w/7/search')
  expect(screen.getByRole('combobox', { name: '投稿した人' })).toHaveValue('')
  expect(screen.getByLabelText('始まりの日')).toHaveValue('')
})

test('URL の条件が欄に入り_戻ると前の条件と結果に戻る', async () => {
  server()
    .on('GET /api/workspaces/7/search?q=a&from=2', found([post(1, { body: 'aの投稿' })]))
    .on('GET /api/workspaces/7/search?q=b&from=2', found([post(2, { body: 'bの投稿' })]))
  const { user, navigate } = renderApp('/w/7/search?q=a&from=2')
  expect(await results()).toHaveTextContent('aの投稿')
  const box = () => screen.getByRole('searchbox', { name: '探す言葉' })
  expect(box()).toHaveValue('a')
  expect(screen.getByRole('combobox', { name: '投稿した人' })).toHaveValue('2')

  await user.clear(box())
  await user.type(box(), 'b{Enter}')
  await waitFor(async () => expect(await results()).toHaveTextContent('bの投稿'))
  expect(box()).toHaveFocus()

  navigate(-1)
  expect(await results()).toHaveTextContent('aの投稿')
  expect(box()).toHaveValue('a')
})

test('AC-F38-5 21件目からも続けて読める', async () => {
  const first = Array.from({ length: 20 }, (_, i) => post(100 - i))
  server()
    .on('GET /api/workspaces/7/search?q=a', found(first, 21, true))
    .on('GET /api/workspaces/7/search?q=a&olderThan=81', found([post(5)], 21))
  const { user } = renderApp('/w/7/search?q=a')
  expect(within(await results()).getAllByRole('listitem')).toHaveLength(20)
  expect(screen.getByRole('status')).toHaveTextContent('21件')

  await user.click(screen.getByRole('button', { name: 'もっと見る' }))

  expect(await screen.findByText('5番の見積もり')).toBeInTheDocument()
  expect(within(await results()).getAllByRole('listitem')).toHaveLength(21)
  expect(screen.queryByRole('button', { name: 'もっと見る' })).toBeNull()
})

test('AC-F38-5 0件なら_その旨を出す', async () => {
  server().on('GET /api/workspaces/7/search?q=a', found([]))
  renderApp('/w/7/search?q=a')

  expect(await screen.findByText(/^見つかりません。/)).toBeInTheDocument()
  expect(screen.queryByRole('list', { name: '検索の結果' })).toBeNull()
})

test('本文のない投稿は_添付の数を出す', async () => {
  const attachment = {
    id: 5,
    kind: 'image' as const,
    fileName: 'a.png',
    byteSize: 1,
    width: null,
    height: null,
  }
  server().on(
    'GET /api/workspaces/7/search?from=2',
    found([post(1, { body: '', attachments: [attachment] })]),
  )
  renderApp('/w/7/search?from=2')

  expect(await results()).toHaveTextContent('添付 1件')
})

test('失敗したら理由を出し_もう一度試せる_言葉が長すぎるときは_そう出す', async () => {
  const api = server().on('GET /api/workspaces/7/search?q=a', problem(500, 'INTERNAL'))
  const { user, navigate } = renderApp('/w/7/search?q=a')
  expect(await screen.findByRole('alert')).toHaveTextContent('通信に失敗しました')

  api.on('GET /api/workspaces/7/search?q=a', found([post(1)]))
  await user.click(screen.getByRole('button', { name: 'もう一度試す' }))
  expect(await results()).toBeInTheDocument()

  const long = 'a'.repeat(101)
  api.on(
    `GET /api/workspaces/7/search?q=${long}`,
    problem(400, 'VALIDATION_ERROR', { errors: [{ field: 'q', code: 'TOO_LONG' }] }),
  )
  navigate(`/w/7/search?q=${long}`)
  expect(await screen.findByText('言葉は100文字以内にしてください')).toBeInTheDocument()
})

test('参加していないワークスペースは S-90', async () => {
  server()
  renderApp('/w/8/search')
  expect(await screen.findByRole('heading', { name: /見つかりません/ })).toBeInTheDocument()
})
