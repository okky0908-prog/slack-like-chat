import { screen, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { Post } from '../lib/api/client'
import { clearCookies, fakeApi, problem } from '../test/fakeApi'
import { lastStomp } from '../test/fakeStomp'
import { renderApp } from '../test/renderApp'

// 相手の既読（docs/features.md F-62、docs/screens.md 3.2・D-07）

const USERS = {
  '1': { displayName: 'アリス', avatarUrl: null, deleted: false },
  '2': { displayName: 'ボブ', avatarUrl: null, deleted: false },
  '3': { displayName: 'キャロル', avatarUrl: null, deleted: false },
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
        root: post(1, { authorId: 1 }),
        posts: [post(3, { authorId: 1, parentId: 10 })],
        users: USERS,
        lastSeq: 1,
        hasBefore: false,
        hasAfter: false,
        readSeq: 3,
        firstUnreadSeq: null,
        readCounts: { '10': 2 },
      },
    })
    .on('GET /api/conversations/70/posts', page([post(1, { authorId: 1 }), post(2)], { '10': 1 }))
    .on('GET /api/conversations/80/posts', page([post(1, { authorId: 1, conversationId: 80 })]))
    .on('GET /api/dms/80', {
      status: 200,
      body: { conversationId: 80, workspaceId: 7, partnerId: 2, partnerLeft: false, users: USERS },
    })
}

function page(posts: Post[], readCounts: Record<string, number> = {}) {
  return {
    status: 200,
    body: { posts, users: USERS, lastSeq: 3, hasBefore: false, hasAfter: false, readCounts },
  }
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

const read = (readCounts: Record<string, number>, conversationId = 70) =>
  lastStomp().message('post.readCounts', { conversationId, readCounts })
const log = (name = '投稿') => within(screen.getByRole('log', { name }))
const mine = (name?: string) => log(name).getAllByRole('article')[0]

beforeEach(() => {
  clearCookies()
  localStorage.clear()
  document.cookie = 'XSRF-TOKEN=t; path=/'
})
afterEach(() => vi.unstubAllGlobals())

async function opened(path = '/w/7/c/70', api = server()) {
  const app = renderApp(path)
  await screen.findAllByText('1番の投稿')
  lastStomp().ready()
  return { ...app, api }
}

test('AC-F62-1 チャンネルでは自分の投稿に数が出て_知らせで増え_他人の投稿には出ない', async () => {
  await opened()
  expect(within(mine()).getByRole('button', { name: '既読 1' })).toBeInTheDocument()

  read({ '10': 3 })
  expect(await screen.findByRole('button', { name: '既読 3' })).toBeInTheDocument()
  read({ '10': 9 }, 80)
  // 他人の投稿と、別の会話の数は出さない
  read({ '20': 5 })
  read({ '10': 4 })
  expect(await screen.findByRole('button', { name: '既読 4' })).toBeInTheDocument()
  expect(screen.getAllByText(/^既読/)).toHaveLength(1)
})

test('AC-F62-1 前後して届いた小さい数では戻らない', async () => {
  await opened()
  read({ '10': 3 })
  read({ '10': 2 })
  expect(await screen.findByRole('button', { name: '既読 3' })).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: '既読 2' })).toBeNull()
})

test('AC-F62-1 DM では_数を出さずに既読とだけ出す', async () => {
  await opened('/w/7/d/80')
  expect(screen.queryByText('既読')).toBeNull()

  read({ '10': 1 }, 80)

  expect(await within(mine()).findByText('既読')).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: /既読/ })).toBeNull()
})

test('AC-F62-1 AC-F62-6 スレッドでは_元の投稿と返信に別々の数を出す', async () => {
  await opened('/w/7/c/70?thread=10')
  const root = await screen.findByRole('log', { name: '返信' })
  expect(within(root).getByRole('button', { name: '既読 2' })).toBeInTheDocument()

  read({ '30': 1 })

  const reply = within(root).getByText('3番の投稿').closest('article')!
  expect(await within(reply).findByRole('button', { name: '既読 1' })).toBeInTheDocument()
})

test('AC-F62-1 切れている間に付いた既読は_つながったときの確認で出る', async () => {
  const { api } = await opened()
  api.on('GET /api/conversations/70/changes?since=3', {
    status: 200,
    body: { tooMany: false, posts: [], users: {}, lastSeq: 3, readCounts: { '10': 2 } },
  })
  lastStomp().ready()
  expect(await screen.findByRole('button', { name: '既読 2' })).toBeInTheDocument()
})

test('AC-F62-2 数を押すと読んだ人の名前が出て_数もその人数に合わせる', async () => {
  const { api, user } = await opened()
  read({ '10': 3 })
  // 1人がいなくなって、知らせより少ない
  api.on('GET /api/posts/10/readers', { status: 200, body: { userIds: [2, 3], users: USERS } })
  await user.click(await screen.findByRole('button', { name: '既読 3' }))

  const dialog = within(await screen.findByRole('dialog', { name: '既読の人' }))
  expect((await dialog.findAllByTestId('person-name')).map((e) => e.textContent)).toEqual([
    'ボブ',
    'キャロル',
  ])
  await user.click(dialog.getByRole('button', { name: '閉じる' }))
  expect(screen.getByRole('button', { name: '既読 2' })).toHaveFocus()
})

test('読んだ人を読めなければ_理由を出す', async () => {
  const { api, user } = await opened()
  api.on('GET /api/posts/10/readers', problem(503, 'UNAVAILABLE'))
  await user.click(screen.getByRole('button', { name: '既読 1' }))

  const dialog = within(await screen.findByRole('dialog', { name: '既読の人' }))
  expect(await dialog.findByRole('alert')).toHaveTextContent('しばらくしてからやり直してください')
})

test('消した投稿には出さない', async () => {
  await opened()
  lastStomp().message('post.changed', {
    workspaceId: 7,
    conversationId: 70,
    changeSeq: 4,
    post: post(1, {
      authorId: 1,
      changeSeq: 4,
      body: null,
      deletedAt: '2026-12-27T02:00:00Z',
      replyCount: 1,
    }),
    users: USERS,
  })
  expect(await screen.findByText('この投稿は削除されました')).toBeInTheDocument()
  expect(screen.queryByText(/^既読/)).toBeNull()
})
