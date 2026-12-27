import { act, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { Post } from '../lib/api/client'
import { clearCookies, fakeApi } from '../test/fakeApi'
import { lastStomp } from '../test/fakeStomp'
import { renderApp } from '../test/renderApp'

// 入力中（docs/features.md F-61、docs/screens.md S-20）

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
    .on('GET /api/posts/10/replies', {
      status: 200,
      body: {
        root: post(1),
        posts: [],
        users: USERS,
        lastSeq: 1,
        hasBefore: false,
        hasAfter: false,
        readSeq: 1,
        firstUnreadSeq: null,
      },
    })
    .on('GET /api/conversations/70/posts', {
      status: 200,
      body: { posts: [post(1)], users: USERS, lastSeq: 1, hasBefore: false, hasAfter: false },
    })
}

function post(seq: number, overrides: Partial<Post> = {}): Post {
  return {
    id: seq * 10,
    conversationId: 70,
    parentId: null,
    authorId: 2,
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

function typing(userId: number, displayName: string, place: object = {}) {
  lastStomp().message('typing', {
    conversationId: 70,
    userId,
    user: { displayName, avatarUrl: null, deleted: false },
    ...place,
  })
}
const posted = (found: Post) =>
  lastStomp().message('post.changed', {
    workspaceId: 7,
    conversationId: 70,
    changeSeq: found.changeSeq,
    post: found,
    users: USERS,
  })
const sent = () => lastStomp().published
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  clearCookies()
  localStorage.clear()
  document.cookie = 'XSRF-TOKEN=t; path=/'
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

async function opened(path = '/w/7/c/70') {
  server()
  const app = renderApp(path)
  await screen.findAllByText('1番の投稿')
  lastStomp().ready()
  return app
}

test('AC-F61-1 AC-F61-2 入力中の人が_1人・2人は名前_3人からは人数で出て_最後の知らせから5秒で消える', async () => {
  await opened()

  typing(2, 'ボブ')
  expect(screen.getByText('ボブさんが入力中')).toBeInTheDocument()
  await wait(2000)
  typing(3, 'キャロル')
  expect(screen.getByText('ボブさん、キャロルさんが入力中')).toBeInTheDocument()
  typing(4, 'デイブ')
  expect(screen.getByText('3人以上が入力中')).toBeInTheDocument()
  await wait(2000)
  typing(2, 'ボブ')
  await wait(3500)
  // キャロルとデイブは5秒たった。ボブは続けている
  expect(screen.getByText('ボブさんが入力中')).toBeInTheDocument()
  await wait(1600)
  expect(screen.queryByText(/入力中$/)).toBeNull()
})

test('AC-F61-1 投稿するとすぐに消え_自分の入力中は出さない', async () => {
  await opened()
  typing(1, 'アリス')
  expect(screen.queryByText(/入力中$/)).toBeNull()

  typing(2, 'ボブ')
  typing(3, 'キャロル')
  // 編集と、スレッドへの返信では消さない
  posted(post(1, { changeSeq: 2 }))
  posted(post(3, { parentId: 10 }))
  expect(screen.getByText('ボブさん、キャロルさんが入力中')).toBeInTheDocument()
  posted(post(4))
  expect(screen.getByText('キャロルさんが入力中')).toBeInTheDocument()
})

test('AC-F61-4 スレッドの入力中は_そのスレッドだけに_本体の分は本体だけに出る', async () => {
  await opened('/w/7/c/70?thread=10')
  const panel = await screen.findByRole('region', { name: 'スレッド' })

  typing(2, 'ボブ', { rootPostId: 10 })
  expect(screen.getAllByText('ボブさんが入力中')).toHaveLength(1)
  expect(within(panel).getByText('ボブさんが入力中')).toBeInTheDocument()
  typing(3, 'キャロル', { rootPostId: 99 })
  typing(4, 'デイブ', { conversationId: 71 })
  expect(screen.queryByText(/キャロル|デイブ/)).toBeNull()

  typing(3, 'キャロル')
  expect(within(panel).queryByText(/キャロル/)).toBeNull()
  expect(screen.getByText('キャロルさんが入力中')).toBeInTheDocument()
})

test('AC-F61-3 AC-F61-4 打つと場所を送り_続けて打っても3秒に1回まで_空にしたときは送らない', async () => {
  const { user } = await opened('/w/7/c/70?thread=10')
  const main = await screen.findByRole('textbox', { name: 'メッセージを入力' })
  const reply = await screen.findByRole('textbox', { name: '返信を入力' })

  await user.type(main, 'あい')
  expect(sent()).toEqual([{ destination: '/app/typing', body: { conversationId: 70 } }])
  await wait(2500)
  await user.type(main, 'う')
  expect(sent()).toHaveLength(1)
  await wait(3300)
  await user.type(reply, 'え')
  expect(sent()).toHaveLength(2)
  expect(sent()[1].body).toEqual({ conversationId: 70, rootPostId: 10 })
  await wait(3300)
  await user.clear(reply)
  expect(sent()).toHaveLength(2)
})

test('つながっていない間は_送らず_入力もできる', async () => {
  const { user } = await opened()
  lastStomp().closed(1006)

  const input = screen.getByRole('textbox', { name: 'メッセージを入力' })
  await user.type(input, 'あ')

  expect(input).toHaveValue('あ')
  expect(sent()).toEqual([])
})
