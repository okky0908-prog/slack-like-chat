import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { Post } from '../lib/api/client'
import { clearCookies, fakeApi, problem } from '../test/fakeApi'
import { lastStomp } from '../test/fakeStomp'
import { renderApp } from '../test/renderApp'

// `?post=` で投稿の場所を開く（docs/screens.md 2.1・S-20、AC-F38-4・AC-F39-3）

const USERS = { '1': { displayName: 'アリス', avatarUrl: null, deleted: false } }

function post(seq: number, overrides: Partial<Post> = {}): Post {
  return {
    id: seq * 10,
    conversationId: 70,
    parentId: null,
    authorId: 1,
    seq,
    changeSeq: seq,
    body: `${seq}番の投稿`,
    mentions: [],
    attachments: [],
    reactions: [],
    replyCount: 0,
    lastReplyAt: null,
    createdAt: '2026-12-27T01:02:00Z',
    editedAt: null,
    deletedAt: null,
    ...overrides,
  }
}

function page(posts: Post[], overrides: Record<string, unknown> = {}) {
  return {
    status: 200,
    body: { posts, users: USERS, lastSeq: 90, hasBefore: false, hasAfter: false, ...overrides },
  }
}

const one = (found: Post) => ({ status: 200, body: { post: found, root: null, users: USERS } })

function server() {
  const channels = [
    {
      conversationId: 70,
      name: 'general',
      description: '',
      isPrivate: false,
      isGeneral: true,
      isMuted: false,
      lastSeq: 0,
      memberCount: 2,
      joined: true,
    },
  ]
  return fakeApi()
    .on('GET /api/me', {
      status: 200,
      body: { id: 1, username: 'alice', displayName: 'アリス', statusText: '', avatarUrl: null },
    })
    .on('GET /api/workspaces', {
      status: 200,
      body: [{ id: 7, name: '開発', role: 'member', generalChannelId: 70 }],
    })
    .on('GET /api/workspaces/7/channels', { status: 200, body: channels })
    .on('GET /api/workspaces/7/sidebar', { status: 200, body: { channels, dms: [], users: {} } })
    .on('GET /api/conversations/70/posts', page([post(89), post(90)], { hasBefore: true }))
    .on('GET /api/posts/500', one(post(50)))
    .on(
      'GET /api/conversations/70/posts?around=50',
      page([post(49), post(50), post(51)], { hasBefore: true, hasAfter: true }),
    )
}

const log = (name = '投稿') => screen.findByRole('log', { name })
const bodies = async (name = '投稿') =>
  within(await log(name))
    .queryAllByTestId('post-body')
    .map((e) => e.textContent)
const highlighted = async (name = '投稿') =>
  [...(await log(name)).querySelectorAll('[data-highlight]')].map((e) =>
    e.getAttribute('data-post-id'),
  )
const pages = (api: ReturnType<typeof server>) =>
  api.calls.filter((c) => /\/(posts|replies)(\?|$)/.test(c.path)).map((c) => c.path)
const location = () => screen.getByTestId('location').textContent

beforeEach(() => {
  clearCookies()
  localStorage.clear()
  document.cookie = 'XSRF-TOKEN=t; path=/'
})
afterEach(() => vi.unstubAllGlobals())

test('AC-F38-4 AC-F39-3 その投稿の前後だけを出して目立たせ_下へも読み進められる', async () => {
  const api = server().on(
    'GET /api/conversations/70/posts?after=51',
    page([post(52), post(90)], { hasBefore: true }),
  )
  renderApp('/w/7/c/70?post=500')

  expect(await bodies()).toEqual(['49番の投稿', '50番の投稿', '51番の投稿'])
  expect(await highlighted()).toEqual(['500'])
  // 最新の一覧は取らない（一度出てから変わると、位置が飛ぶ）
  expect(pages(api)).toEqual(['/api/conversations/70/posts?around=50'])

  // jsdom では高さがすべて 0 なので、スクロールすると一番下にいるとみなされる
  const element = await log()
  Object.defineProperties(element, {
    clientHeight: { configurable: true, value: 300 },
    scrollHeight: { configurable: true, value: 900 },
  })
  element.scrollTop = 590
  fireEvent.scroll(element)

  await waitFor(async () => expect(await bodies()).toHaveLength(5))
  expect(screen.queryByRole('button', { name: /最新の投稿/ })).toBeNull()
})

test('AC-F39-4 下に続きがある間は_最新へ移るボタンを出し_新しい投稿が届いたら分かる', async () => {
  const api = server()
  const { user } = renderApp('/w/7/c/70?post=500')
  await bodies()
  lastStomp().connected()
  expect(screen.getByRole('button', { name: '最新の投稿' })).toBeInTheDocument()

  act(() =>
    lastStomp().message('post.changed', {
      conversationId: 70,
      changeSeq: 91,
      post: post(91),
      users: USERS,
    }),
  )
  expect(await bodies()).toHaveLength(3)
  api.on('GET /api/conversations/70/posts', page([post(90), post(91)], { lastSeq: 91 }))
  await user.click(await screen.findByRole('button', { name: '新しい投稿' }))

  await waitFor(async () => expect(await bodies()).toEqual(['90番の投稿', '91番の投稿']))
  expect(screen.queryByRole('button', { name: /(新しい|最新の)投稿/ })).toBeNull()
})

test('古い投稿を見ているときに送ると_最新へ移り_送ったものが出る', async () => {
  const api = server()
  api.on('POST /api/conversations/70/posts', (call) => {
    const sent = post(91, { body: (call.body as { body: string }).body })
    return { ...one(sent), status: 201 }
  })
  const { user } = renderApp('/w/7/c/70?post=500')
  await bodies()

  await user.type(screen.getByRole('textbox', { name: 'メッセージを入力' }), '送ります{Enter}')

  await waitFor(async () =>
    expect(await bodies()).toEqual(['89番の投稿', '90番の投稿', '送ります']),
  )
})

test('AC-F38-4 返信なら_スレッドを開いて_その返信を目立たせ_閉じると本体だけになる', async () => {
  const root = post(10, { replyCount: 60 })
  const reply = post(50, { parentId: 100 })
  const api = server()
    .on('GET /api/posts/500', one(reply))
    .on(
      'GET /api/posts/100/replies?around=50',
      page([post(49, { parentId: 100 }), reply], { root, hasAfter: true }),
    )
  const { user } = renderApp('/w/7/c/70?post=500')

  expect(await highlighted('返信')).toEqual(['500'])
  expect(location()).toBe('/w/7/c/70?post=500&thread=100')
  expect(await bodies()).toEqual(['89番の投稿', '90番の投稿'])
  expect(await highlighted()).toEqual([])
  expect(screen.getByRole('button', { name: '最新の返信' })).toBeInTheDocument()
  expect(pages(api)).not.toContain('/api/posts/100/replies')

  await user.click(screen.getByRole('button', { name: 'スレッドを閉じる' }))
  expect(location()).toBe('/w/7/c/70')
  expect(screen.queryByRole('log', { name: '返信' })).toBeNull()
})

test('本体の投稿を開いたまま_スレッドを開いて閉じても_本体の場所は変わらない', async () => {
  const api = server().on('GET /api/posts/500/replies', page([], { root: post(50) }))
  const { user } = renderApp('/w/7/c/70?post=500')
  await bodies()

  await user.click(
    within((await log()).querySelector<HTMLElement>('[data-highlight]')!).getByRole('button', {
      name: '返信する',
    }),
  )
  await log('返信')
  await user.click(screen.getByRole('button', { name: 'スレッドを閉じる' }))

  expect(location()).toBe('/w/7/c/70?post=500')
  expect(await bodies()).toHaveLength(3)
  expect(pages(api).filter((p) => p.includes('conversations'))).toHaveLength(1)
})

test.each([
  ['ない・消えた・見られない投稿', problem(404, 'NOT_FOUND')],
  ['ほかの会話の投稿', one(post(50, { conversationId: 71 }))],
])('%sなら_その旨と最新の投稿を出す', async (_, response) => {
  server().on('GET /api/posts/500', response)
  renderApp('/w/7/c/70?post=500')

  expect(await bodies()).toEqual(['89番の投稿', '90番の投稿'])
  expect(screen.getByRole('alert')).toHaveTextContent('この投稿はもうありません')
  expect(await highlighted()).toEqual([])
})

test('投稿の番号として読めない値は_ないものとして扱う', async () => {
  server()
  renderApp('/w/7/c/70?post=abc')

  expect(await bodies()).toEqual(['89番の投稿', '90番の投稿'])
  expect(screen.queryByRole('alert')).toBeNull()
})

test('AC-F39-1 出している投稿がすべて消えても_続きは最新から取り直す', async () => {
  const api = server().on('GET /api/conversations/70/posts', page([post(90)], { hasBefore: true }))
  renderApp('/w/7/c/70')
  await bodies()
  lastStomp().connected()
  act(() =>
    lastStomp().message('post.changed', {
      conversationId: 70,
      changeSeq: 91,
      post: post(90, { changeSeq: 91, body: null, deletedAt: '2026-12-27T02:00:00Z' }),
      users: USERS,
    }),
  )
  expect(await bodies()).toEqual([])

  api.on('GET /api/conversations/70/posts', page([post(88), post(89)], { lastSeq: 91 }))
  fireEvent.scroll(await log())

  await waitFor(async () => expect(await bodies()).toEqual(['88番の投稿', '89番の投稿']))
})

test('同じ会話の別の投稿へ移ると_そこを開き直す', async () => {
  server()
    .on('GET /api/posts/300', one(post(30)))
    .on('GET /api/conversations/70/posts?around=30', page([post(30)], { hasAfter: true }))
  const { navigate } = renderApp('/w/7/c/70?post=500')
  await bodies()

  navigate('/w/7/c/70?post=300')

  await waitFor(async () => expect(await bodies()).toEqual(['30番の投稿']))
  expect(await highlighted()).toEqual(['300'])
})
