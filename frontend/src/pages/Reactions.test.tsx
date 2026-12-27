import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { Post } from '../lib/api/client'
import { clearCookies, fakeApi, problem, type FakeResponse } from '../test/fakeApi'
import { lastStomp } from '../test/fakeStomp'
import { renderApp } from '../test/renderApp'

// 絵文字リアクション（docs/screens.md 3.2・D-07、docs/features.md F-36）

const USERS = {
  '1': { displayName: 'アリス', avatarUrl: null, deleted: false },
  '2': { displayName: 'ボブ', avatarUrl: null, deleted: false },
  '3': { displayName: '退会したユーザー', avatarUrl: null, deleted: true },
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

const result = (changed: Post): FakeResponse => ({
  status: 200,
  body: { post: changed, root: null, users: USERS },
})

function server(posts: Post[]) {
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
    .on('GET /api/conversations/70/posts', {
      status: 200,
      body: {
        posts,
        users: USERS,
        lastSeq: posts.at(-1)?.seq ?? 0,
        hasBefore: false,
        hasAfter: false,
      },
    })
}

async function open(url = '/w/7/c/70') {
  renderApp(url)
  await screen.findByRole('log', { name: '投稿' })
  lastStomp().connected()
}

const item = (index = 0) =>
  within(within(screen.getByRole('log', { name: '投稿' })).getAllByRole('article')[index])
const opener = (index = 0) => item(index).getByRole('button', { name: 'リアクション' })
const candidates = (index = 0) => item(index).queryByRole('group', { name: 'リアクションを選ぶ' })
const sent = (api: ReturnType<typeof server>) =>
  api.calls.filter((c) => c.path.includes('/reactions/')).map((c) => `${c.method} ${c.path}`)

beforeEach(() => {
  clearCookies()
  localStorage.clear()
  document.cookie = 'XSRF-TOKEN=t; path=/'
})
afterEach(() => vi.unstubAllGlobals())

test('AC-F36-1 AC-F36-4 候補の6個から選ぶと_自分のものとして数が出て_もう一度押すと外れる', async () => {
  const api = server([post(1)])
    .on(
      'PUT /api/posts/10/reactions/heart',
      result(post(1, { changeSeq: 2, reactions: [{ emoji: 'heart', userIds: [1] }] })),
    )
    .on('DELETE /api/posts/10/reactions/heart', result(post(1, { changeSeq: 3 })))
  await open()

  expect(opener()).toHaveAttribute('aria-expanded', 'false')
  fireEvent.click(opener())
  expect(opener()).toHaveAttribute('aria-expanded', 'true')
  const choices = within(candidates()!).getAllByRole('button')
  expect(choices.map((e) => e.textContent)).toEqual(['👍', '❤️', '😂', '🎉', '😮', '🙏'])
  expect(choices[0]).toHaveFocus()
  fireEvent.click(choices[1])

  expect(candidates()).toBeNull()
  expect(opener()).toHaveFocus()
  const mine = await item().findByRole('button', { name: '❤️ 1人' })
  expect(mine).toHaveTextContent('❤️ 1')
  expect(mine).toHaveAttribute('aria-pressed', 'true')

  // 外して丸いボタンごと消えたら、フォーカスは開くボタンへ戻る
  mine.focus()
  fireEvent.click(mine)
  await waitFor(() => expect(item().queryByRole('button', { name: /人$/ })).toBeNull())
  expect(opener()).toHaveFocus()
  expect(sent(api)).toEqual([
    'PUT /api/posts/10/reactions/heart',
    'DELETE /api/posts/10/reactions/heart',
  ])
})

test('AC-F36-1 ほかの人が付けると数が変わり_自分のものとは見分けられ_押すと自分も付く', async () => {
  const api = server([post(1)]).on(
    'PUT /api/posts/10/reactions/tada',
    result(post(1, { changeSeq: 3, reactions: [{ emoji: 'tada', userIds: [1, 2] }] })),
  )
  await open()

  act(() =>
    lastStomp().message('post.changed', {
      conversationId: 70,
      changeSeq: 2,
      post: post(1, { changeSeq: 2, reactions: [{ emoji: 'tada', userIds: [2] }] }),
      users: USERS,
    }),
  )
  const others = await item().findByRole('button', { name: '🎉 1人' })
  expect(others).toHaveAttribute('aria-pressed', 'false')
  expect(others).toHaveAttribute('title', 'ボブ')
  fireEvent.click(others)

  expect(await item().findByRole('button', { name: '🎉 2人' })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  expect(sent(api)).toEqual(['PUT /api/posts/10/reactions/tada'])
})

test('AC-F36-1 候補から_もう付けているものを選ぶと外れる', async () => {
  const api = server([post(1, { reactions: [{ emoji: 'joy', userIds: [1, 2] }] })]).on(
    'DELETE /api/posts/10/reactions/joy',
    result(post(1, { changeSeq: 2, reactions: [{ emoji: 'joy', userIds: [2] }] })),
  )
  await open()

  fireEvent.click(opener())
  expect(within(candidates()!).getByRole('button', { name: '👍' })).toHaveAttribute(
    'aria-pressed',
    'false',
  )
  const joy = within(candidates()!).getByRole('button', { name: '😂' })
  expect(joy).toHaveAttribute('aria-pressed', 'true')
  fireEvent.click(joy)

  expect(await item().findByRole('button', { name: '😂 1人' })).toBeInTheDocument()
  expect(sent(api)).toEqual(['DELETE /api/posts/10/reactions/joy'])
})

test('AC-F36-3 送っている間に続けて押しても_同じものは1回だけ送り_ほかの絵文字は送る', async () => {
  let respond: (response: FakeResponse) => void = () => {}
  const reactions = [
    { emoji: 'heart', userIds: [2] },
    { emoji: 'joy', userIds: [2] },
  ]
  const api = server([post(1, { reactions })])
    .on(
      'PUT /api/posts/10/reactions/heart',
      () => new Promise<FakeResponse>((resolve) => (respond = resolve)),
    )
    .on('PUT /api/posts/10/reactions/joy', () => new Promise<FakeResponse>(() => {}))
  await open()

  const heart = item().getByRole('button', { name: '❤️ 1人' })
  fireEvent.click(heart)
  fireEvent.click(heart)
  fireEvent.click(item().getByRole('button', { name: '😂 1人' }))
  await waitFor(() => expect(sent(api)).toHaveLength(2))
  expect(sent(api)).toEqual([
    'PUT /api/posts/10/reactions/heart',
    'PUT /api/posts/10/reactions/joy',
  ])

  // 終われば、また押せる
  respond(
    result(
      post(1, { changeSeq: 2, reactions: [{ emoji: 'heart', userIds: [1, 2] }, reactions[1]] }),
    ),
  )
  fireEvent.click(await item().findByRole('button', { name: '❤️ 2人' }))
  await waitFor(() => expect(sent(api)).toContain('DELETE /api/posts/10/reactions/heart'))
})

test('AC-F36-2 付けた人の名前を_絵文字ごとに見られ_開いている間の変化も出る', async () => {
  server([
    post(1, {
      reactions: [
        { emoji: 'heart', userIds: [1, 2] },
        { emoji: 'pray', userIds: [3] },
      ],
    }),
  ])
  await open()

  fireEvent.click(item().getByRole('button', { name: '付けた人' }))

  const dialog = within(screen.getByRole('dialog', { name: 'リアクションした人' }))
  const names = (emoji: string) =>
    within(dialog.getByRole('list', { name: emoji }))
      .getAllByRole('listitem')
      .map((e) => within(e).getByTestId('person-name').textContent)
  expect(names('❤️ 2人')).toEqual(['アリス', 'ボブ'])
  expect(names('🙏 1人')).toEqual(['退会したユーザー'])

  act(() =>
    lastStomp().message('post.changed', {
      conversationId: 70,
      changeSeq: 2,
      post: post(1, { changeSeq: 2, reactions: [{ emoji: 'heart', userIds: [2] }] }),
      users: USERS,
    }),
  )
  await waitFor(() => expect(names('❤️ 1人')).toEqual(['ボブ']))
  expect(dialog.queryByRole('list', { name: /🙏/ })).toBeNull()

  fireEvent.click(dialog.getByRole('button', { name: '閉じる' }))
  expect(screen.queryByRole('dialog')).toBeNull()
})

test('AC-F36-4 消えた投稿と_編集している間は_付けられない', async () => {
  server([
    post(1, { authorId: 1 }),
    post(2, { body: null, deletedAt: '2026-12-27T02:00:00Z', replyCount: 1 }),
  ])
  await open()

  expect(item(1).queryByRole('button', { name: 'リアクション' })).toBeNull()
  fireEvent.click(opener())
  fireEvent.click(item().getByRole('button', { name: '編集' }))
  expect(candidates()).toBeNull()
  expect(item().queryByRole('button', { name: 'リアクション' })).toBeNull()
})

test('付けられなかったら_その投稿に理由を出し_次に押すと消える', async () => {
  const api = server([post(1), post(2)]).on(
    'PUT /api/posts/20/reactions/thumbs_up',
    problem(404, 'NOT_FOUND'),
  )
  await open()

  fireEvent.click(opener(1))
  fireEvent.click(within(candidates(1)!).getByRole('button', { name: '👍' }))
  expect(await item(1).findByRole('alert')).toHaveTextContent('この投稿はもうありません')
  expect(item(0).queryByRole('alert')).toBeNull()

  api.on('PUT /api/posts/20/reactions/thumbs_up', () => new Promise<FakeResponse>(() => {}))
  fireEvent.click(opener(1))
  fireEvent.click(within(candidates(1)!).getByRole('button', { name: '👍' }))
  await waitFor(() => expect(item(1).queryByRole('alert')).toBeNull())
})

test('候補は1つの投稿にだけ開き_Esc で閉じて開くボタンへ戻る', async () => {
  server([post(1), post(2)])
  await open()

  fireEvent.click(opener(0))
  fireEvent.click(opener(1))
  expect(candidates(0)).toBeNull()
  fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
  expect(candidates(1)).toBeNull()
  expect(opener(1)).toHaveFocus()

  fireEvent.click(opener(1))
  fireEvent.click(opener(1))
  expect(candidates(1)).toBeNull()
})

test('AC-F33-3 スレッドの返信にも付けられ_候補の Esc ではスレッドは閉じない', async () => {
  const root = post(1, { replyCount: 1 })
  const reply = post(2, { parentId: 10 })
  const api = server([root])
    .on('GET /api/posts/10/replies', {
      status: 200,
      body: { root, posts: [reply], users: USERS, lastSeq: 2, hasBefore: false, hasAfter: false },
    })
    .on(
      'PUT /api/posts/20/reactions/pray',
      result({ ...reply, changeSeq: 3, reactions: [{ emoji: 'pray', userIds: [1] }] }),
    )
  await open('/w/7/c/70?thread=10')
  const thread = within(await screen.findByRole('log', { name: '返信' }))
  const last = within(thread.getAllByRole('article')[1])

  fireEvent.click(last.getByRole('button', { name: 'リアクション' }))
  fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
  expect(last.queryByRole('group')).toBeNull()
  expect(screen.getByRole('region', { name: 'スレッド' })).toBeInTheDocument()

  fireEvent.click(last.getByRole('button', { name: 'リアクション' }))
  fireEvent.click(last.getByRole('button', { name: '🙏' }))
  expect(await last.findByRole('button', { name: '🙏 1人' })).toBeInTheDocument()
  expect(sent(api)).toEqual(['PUT /api/posts/20/reactions/pray'])
})
