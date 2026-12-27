import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { Post } from '../lib/api/client'
import { clearCookies, fakeApi, problem } from '../test/fakeApi'
import { lastStomp } from '../test/fakeStomp'
import { renderApp } from '../test/renderApp'

// 未読と既読（docs/screens.md 3.1・S-20、F-50・F-52・AC-F13-2）

const USERS = {
  '1': { displayName: 'アリス', avatarUrl: null, deleted: false },
  '2': { displayName: 'ボブ', avatarUrl: null, deleted: false },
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

function page(posts: Post[], overrides: Record<string, unknown> = {}) {
  return {
    status: 200,
    body: {
      posts,
      users: USERS,
      lastSeq: posts.at(-1)?.seq ?? 0,
      hasBefore: false,
      hasAfter: false,
      readSeq: 0,
      firstUnreadSeq: null,
      ...overrides,
    },
  }
}

const channel = (conversationId: number, name: string, hasUnread = false, lastSeq = 0) => ({
  conversationId,
  name,
  description: '',
  isPrivate: false,
  isGeneral: conversationId === 70,
  isMuted: false,
  hasUnread,
  mentionCount: 0,
  lastSeq,
  memberCount: 2,
  joined: true,
})

function sidebar({ dev = false, dm = 0 } = {}) {
  return {
    status: 200,
    body: {
      channels: [channel(70, 'general'), channel(71, 'dev', dev, 20)],
      dms: [
        {
          conversationId: 80,
          partnerId: 2,
          unreadCount: dm,
          lastPostAt: '2026-12-27T01:00:00Z',
          lastSeq: 20,
        },
      ],
      activityUnreadCount: 0,
      users: USERS,
    },
  }
}

function server(posts = page([]), items = sidebar()) {
  const state = (call: { path: string; body: unknown }) => ({
    status: 200,
    body: {
      workspaceId: 7,
      conversationId: 70,
      readSeq: (call.body as { seq?: number }).seq ?? 0,
      lastSeq: 999,
      unreadCount: 0,
      rewound: call.path.endsWith('unread-from'),
    },
  })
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
      body: [channel(70, 'general'), channel(71, 'dev')],
    })
    .on('GET /api/workspaces/7/sidebar', items)
    .on('GET /api/conversations/70/posts', posts)
    .on('PUT /api/conversations/70/read', state)
    .on('PUT /api/conversations/70/unread-from', state)
}

/** jsdom には配置がないので、投稿を1件100px、一覧の枠を300px とみなす。真偽で、枠が見えているか */
function fakeLayout() {
  const layout = { shown: true }
  const define = (name: string, get: (this: HTMLElement) => number) =>
    vi.spyOn(HTMLElement.prototype, name as 'offsetTop', 'get').mockImplementation(get)
  const isPost = (e: Element) => e.matches('[data-post-id]')
  define('offsetHeight', function () {
    return isPost(this) ? 100 : 0
  })
  define('offsetTop', function () {
    const siblings = [...(this.parentElement?.children ?? [])]
    return siblings.slice(0, siblings.indexOf(this)).filter(isPost).length * 100
  })
  vi.spyOn(Element.prototype, 'clientHeight', 'get').mockImplementation(function (this: Element) {
    return this.getAttribute('role') === 'log' && layout.shown ? 300 : 0
  })
  vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockImplementation(function (this: Element) {
    return this.querySelectorAll(':scope > [data-post-id]').length * 100
  })
  // ブラウザと同じように、下の端で止める
  const tops = new WeakMap<Element, number>()
  vi.spyOn(Element.prototype, 'scrollTop', 'get').mockImplementation(function (this: Element) {
    return tops.get(this) ?? 0
  })
  vi.spyOn(Element.prototype, 'scrollTop', 'set').mockImplementation(function (
    this: Element,
    top: number,
  ) {
    tops.set(this, Math.max(0, Math.min(top, this.scrollHeight - this.clientHeight)))
  })
  return layout
}

const link = (name: string | RegExp) => screen.findByRole('link', { name })
const reads = (api: ReturnType<typeof server>) =>
  api.calls.filter((c) => c.path.endsWith('/read')).map((c) => c.body)
const log = () => screen.findByRole('log', { name: '投稿' })
const line = () => screen.queryByRole('separator', { name: 'ここから未読' })
/** 画面を閉じ、待たずに送られた既読を返す */
async function readsAfterClose(api: ReturnType<typeof server>, unmount: () => void) {
  unmount()
  await new Promise((resolve) => setTimeout(resolve, 50))
  return reads(api)
}
const SLOW = { timeout: 3000 }

function changed(conversationId: number, found: Post, workspaceId = 7) {
  return {
    workspaceId,
    conversationId,
    changeSeq: found.changeSeq,
    post: { ...found, conversationId },
    users: USERS,
  }
}

function hide(state: 'hidden' | 'visible') {
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(state)
  fireEvent(document, new Event('visibilitychange'))
}

beforeEach(() => {
  clearCookies()
  localStorage.clear()
  document.cookie = 'XSRF-TOKEN=t; path=/'
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

test('AC-F50-1 AC-F50-4 未読のチャンネルは文字でも分かり_DMとタブには数が出る', async () => {
  server(page([]), sidebar({ dev: true, dm: 100 }))
  renderApp('/w/7/c/70')

  expect(await link('# dev（未読あり）')).toBeInTheDocument()
  expect(screen.getByRole('link', { name: '# general' })).toBeInTheDocument()
  expect(await link(/ボブ.*未読 99\+件/)).toBeInTheDocument()
  await waitFor(() => expect(document.title).toBe('(99+) # general | 開発 | Slack風チャット'))
})

test('AC-F50-1 届いた投稿で_再読み込みなしで印と数が出る', async () => {
  server()
  renderApp('/w/7/c/70')
  await link('# dev')
  lastStomp().connected()

  lastStomp().message('post.changed', changed(71, post(21)))
  lastStomp().message('post.changed', changed(80, post(21)))

  expect(await link('# dev（未読あり）')).toBeInTheDocument()
  expect(await link(/ボブ.*未読 1件/)).toBeInTheDocument()
  await waitFor(() => expect(document.title).toMatch(/^\(1\) /))
})

test('AC-F50-2 未読の投稿が消えたら_サイドバーを取り直す', async () => {
  const api = server(page([]), sidebar({ dm: 2 }))
  renderApp('/w/7/c/70')
  await link(/未読 2件/)
  lastStomp().connected()
  api.on('GET /api/workspaces/7/sidebar', sidebar({ dm: 1 }))

  lastStomp().message(
    'post.changed',
    changed(80, post(3, { changeSeq: 21, deletedAt: '2026-12-27T01:03:00Z', body: null })),
  )

  expect(await link(/未読 1件/)).toBeInTheDocument()
})

test('AC-F52-1 別の端末で読むと_この画面の未読も消える', async () => {
  server(page([]), sidebar({ dev: true }))
  renderApp('/w/7/c/70')
  await link('# dev（未読あり）')
  lastStomp().connected()

  lastStomp().message('read.changed', {
    workspaceId: 7,
    conversationId: 71,
    readSeq: 20,
    lastSeq: 20,
    unreadCount: 0,
    rewound: false,
  })

  expect(await link('# dev')).toBeInTheDocument()
})

test('AC-F13-2 開いていないワークスペースに投稿が届くと_切替の一覧に印が付き_読むと取り直す', async () => {
  const api = server()
  const { user } = renderApp('/w/7/c/70')
  await link('# dev')
  lastStomp().connected()
  const workspaces = (hasUnread: boolean) => ({
    status: 200,
    body: [
      { id: 7, name: '開発', role: 'member', generalChannelId: 70, hasUnread: false },
      { id: 8, name: '営業', role: 'member', generalChannelId: 90, hasUnread },
    ],
  })
  // ミュート中かはここでは分からないので、サーバーに聞く
  api.on('GET /api/workspaces', workspaces(true))
  lastStomp().message('post.changed', changed(90, post(5), 8))

  await user.click(screen.getByRole('button', { name: /ワークスペースの切替/ }))
  expect(await link('営業（未読あり）')).toBeInTheDocument()
  expect(screen.getByRole('link', { name: '開発' })).toBeInTheDocument()

  const before = api.calls.filter((c) => c.path === '/api/workspaces').length
  // もう印が付いていれば、聞き直さない
  lastStomp().message('post.changed', changed(90, post(6), 8))
  api.on('GET /api/workspaces', workspaces(false))
  lastStomp().message('read.changed', {
    workspaceId: 8,
    conversationId: 90,
    readSeq: 5,
    lastSeq: 5,
    unreadCount: 0,
    rewound: false,
  })
  await waitFor(
    () => expect(api.calls.filter((c) => c.path === '/api/workspaces')).toHaveLength(before + 1),
    SLOW,
  )
  expect(await link('営業')).toBeInTheDocument()
})

test('AC-F52-1 AC-F52-3 未読の始まりに線が出て_最後まで表示すると既読を送る_線は動かない', async () => {
  fakeLayout()
  const api = server(page([post(1), post(2), post(3)], { readSeq: 1, firstUnreadSeq: 2 }))
  renderApp('/w/7/c/70')

  await waitFor(() => expect(line()).toBeInTheDocument())
  expect(line()!.nextElementSibling).toHaveAttribute('data-post-id', '20')
  await waitFor(() => expect(reads(api)).toEqual([{ seq: 3 }]), SLOW)
  expect(line()!.nextElementSibling).toHaveAttribute('data-post-id', '20')
})

test('AC-F52-3 未読がなければ_線を出さず_既読も送らない', async () => {
  fakeLayout()
  const api = server(page([post(1), post(2)], { readSeq: 2 }))
  const view = renderApp('/w/7/c/70')
  await screen.findByText('2番の投稿')

  expect(line()).toBeNull()
  expect(await readsAfterClose(api, view.unmount)).toEqual([])
})

test('AC-F52-3 最新の50件より前から未読なら_未読の始まりの前後を取り直して出す', async () => {
  const api = server(
    page([post(89), post(90)], { hasBefore: true, readSeq: 9, firstUnreadSeq: 10 }),
  )
  api.on(
    'GET /api/conversations/70/posts?around=10',
    page([post(9), post(10), post(11)], { hasBefore: true, hasAfter: true, firstUnreadSeq: 10 }),
  )
  renderApp('/w/7/c/70')

  await waitFor(() => expect(line()?.nextElementSibling).toHaveAttribute('data-post-id', '100'))
  expect(screen.queryByText('90番の投稿')).toBeNull()
  expect(screen.getByRole('button', { name: '最新の投稿' })).toBeInTheDocument()
})

test('AC-F52-2 上のほうを読んでいる間は_表示したところまでを既読にする', async () => {
  fakeLayout()
  const posts = Array.from({ length: 9 }, (_, i) => post(i + 1))
  const api = server(page(posts, { readSeq: 1, firstUnreadSeq: 2 }))
  const view = renderApp('/w/7/c/70')
  const element = await log()
  await waitFor(() => expect(line()).toBeInTheDocument())
  // 線（2件目の上）が見える位置から始まる：60px〜360px に、3件目までの全部が入る
  expect(element.scrollTop).toBe(60)

  expect(await readsAfterClose(api, view.unmount)).toEqual([{ seq: 3 }])
})

test('AC-F52-2 裏のタブに届いた投稿は既読にせず_表に戻ると送る', async () => {
  fakeLayout()
  const api = server(page([post(1)], { readSeq: 1 }))
  renderApp('/w/7/c/70')
  await screen.findByText('1番の投稿')
  lastStomp().connected()
  hide('hidden')
  lastStomp().message('post.changed', changed(70, post(2)))
  await screen.findByText('2番の投稿')
  await new Promise((resolve) => setTimeout(resolve, 1200))
  expect(reads(api)).toEqual([])

  hide('visible')
  await waitFor(() => expect(reads(api)).toEqual([{ seq: 2 }]), SLOW)
})

test('画面の幅が狭く_一覧が隠れている間は_既読にしない', async () => {
  const layout = fakeLayout()
  layout.shown = false
  const api = server(page([post(1)]))
  const view = renderApp('/w/7/c/70')
  await screen.findByText('1番の投稿')

  expect(await readsAfterClose(api, view.unmount)).toEqual([])
})

test('AC-F52-4 ここから未読にすると_その投稿の上に線が出て_開き直すまで既読を送らない', async () => {
  fakeLayout()
  const api = server(page([post(1), post(2), post(3)], { readSeq: 3 }))
  const { user, unmount } = renderApp('/w/7/c/70')
  const target = (await screen.findByText('2番の投稿')).closest('article')!
  lastStomp().connected()

  await user.click(within(target).getByRole('button', { name: 'ここから未読にする' }))

  await waitFor(() => expect(line()?.nextElementSibling).toBe(target))
  expect(api.calls.find((c) => c.path.endsWith('/unread-from'))?.body).toEqual({ postId: 20 })
  lastStomp().message('post.changed', changed(70, post(4)))
  await screen.findByText('4番の投稿')
  expect(await readsAfterClose(api, unmount)).toEqual([])
})

test('AC-F52-4 別の画面で「ここから未読」にしたときも_自動の既読を止める', async () => {
  fakeLayout()
  const api = server(page([post(1)], { readSeq: 1 }))
  const { unmount } = renderApp('/w/7/c/70')
  await screen.findByText('1番の投稿')
  lastStomp().connected()
  lastStomp().message('read.changed', {
    workspaceId: 7,
    conversationId: 70,
    readSeq: 0,
    lastSeq: 1,
    unreadCount: 1,
    rewound: true,
  })
  lastStomp().message('post.changed', changed(70, post(2)))
  await screen.findByText('2番の投稿')

  expect(await readsAfterClose(api, unmount)).toEqual([])
})

test('「ここから未読」に失敗したら_理由を出し_線は出さない', async () => {
  const api = server(page([post(1)], { readSeq: 1 }))
  api.on('PUT /api/conversations/70/unread-from', problem(404, 'NOT_FOUND'))
  const { user } = renderApp('/w/7/c/70')

  await user.click(await screen.findByRole('button', { name: 'ここから未読にする' }))

  expect(await screen.findByRole('alert')).toHaveTextContent('この投稿はもうありません')
  expect(line()).toBeNull()
})

test('AC-F52-2 裏で開いたタブは_表に出したときに既読を送る', async () => {
  fakeLayout()
  hide('hidden')
  const api = server(page([post(1)]))
  renderApp('/w/7/c/70')
  await screen.findByText('1番の投稿')

  hide('visible')
  await waitFor(() => expect(reads(api)).toEqual([{ seq: 1 }]), SLOW)
})

test('AC-F52-1 最後まで表示したら_サーバーの応答を待たずに印を消す', async () => {
  fakeLayout()
  const items = sidebar()
  items.body.channels[0].lastSeq = 1
  const api = server(page([post(1)]), items)
  api.on('PUT /api/conversations/70/read', () => new Promise(() => {}))
  renderApp('/w/7/c/70')
  await link('# dev')
  lastStomp().connected()
  lastStomp().message('post.changed', changed(70, post(2)))
  await screen.findByText('2番の投稿')

  expect(await link('# general')).toBeInTheDocument()
})

test('AC-F13-2 別のワークスペースへ移ると_今まで開いていたものの印を取り直す', async () => {
  const api = server()
  const { navigate } = renderApp('/w/7/c/70')
  await link('# dev')
  const count = () => api.calls.filter((c) => c.path === '/api/workspaces').length
  const before = count()

  navigate('/w/8/c/90')
  await waitFor(() => expect(count()).toBe(before + 1))
})

test('一覧の大きさが変わると既読を確かめ直し_閉じる途中の知らせではエラーにしない', async () => {
  const layout = fakeLayout()
  layout.shown = false
  const resized: (() => void)[] = []
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: () => void) {
        resized.push(callback)
      }
      observe() {}
      disconnect() {}
    },
  )
  const api = server(page([post(1)]))
  const { unmount } = renderApp('/w/7/c/70')
  await screen.findByText('1番の投稿')

  // サイドバーを閉じて、一覧が見えるようになった
  layout.shown = true
  resized.forEach((callback) => callback())
  expect(await readsAfterClose(api, unmount)).toEqual([{ seq: 1 }])

  expect(() => resized.forEach((callback) => callback())).not.toThrow()
})

test('AC-F52-4 「ここから未読」の応答で_つながっていなくてもサイドバーに印が付く', async () => {
  const items = sidebar()
  items.body.channels[0].lastSeq = 3
  const api = server(page([post(1), post(2), post(3)], { readSeq: 3 }), items)
  api.on('PUT /api/conversations/70/unread-from', {
    status: 200,
    body: {
      workspaceId: 7,
      conversationId: 70,
      readSeq: 1,
      lastSeq: 3,
      unreadCount: 2,
      rewound: true,
    },
  })
  const { user } = renderApp('/w/7/c/70')
  const target = (await screen.findByText('2番の投稿')).closest('article')!
  await link('# general')

  await user.click(within(target).getByRole('button', { name: 'ここから未読にする' }))

  expect(await link('# general（未読あり）')).toBeInTheDocument()
})

const thread = (posts: Post[], overrides: Record<string, unknown> = {}) => {
  const found = page(posts, overrides)
  return { ...found, body: { ...found.body, root: post(1, { replyCount: posts.length }) } }
}
const replies = [2, 3, 4].map((seq) => post(seq, { parentId: 10 }))
const threadReads = (api: ReturnType<typeof server>) =>
  api.calls.filter((c) => c.path === '/api/posts/10/thread-read').map((c) => c.body)

test('AC-F53-1 スレッドを開くと_未読の返信の上に線が出て_表示したところまでを既読にする', async () => {
  fakeLayout()
  const api = server(page([post(1, { replyCount: 3 })], { readSeq: 1 }))
    .on('GET /api/posts/10/replies', thread(replies, { readSeq: 2, firstUnreadSeq: 3 }))
    .on('PUT /api/posts/10/thread-read', { status: 204 })
  renderApp('/w/7/c/70?thread=10')

  const list = await screen.findByRole('log', { name: '返信' })
  const mark = await within(list).findByRole('separator', { name: 'ここから未読' })
  expect(mark.nextElementSibling).toHaveAttribute('data-post-id', '30')
  await waitFor(() => expect(threadReads(api)).toEqual([{ seq: 4 }]), SLOW)
  // 本体の既読は送らない
  expect(reads(api)).toEqual([])
})

test('AC-F52-4 本体で「ここから未読」にしても_スレッドの既読は止めない', async () => {
  fakeLayout()
  const api = server(page([post(1, { replyCount: 3 })], { readSeq: 1, lastSeq: 4 }))
    .on('GET /api/posts/10/replies', thread(replies, { readSeq: 4 }))
    .on('PUT /api/posts/10/thread-read', { status: 204 })
  renderApp('/w/7/c/70?thread=10')
  await screen.findByText('4番の投稿')
  lastStomp().connected()
  lastStomp().message('read.changed', {
    workspaceId: 7,
    conversationId: 70,
    readSeq: 0,
    lastSeq: 4,
    unreadCount: 1,
    rewound: true,
  })

  lastStomp().message('post.changed', changed(70, post(5, { parentId: 10 })))

  await waitFor(() => expect(threadReads(api)).toEqual([{ seq: 5 }]), SLOW)
})

test('AC-F37-4 AC-F51-2 読んだ位置より前の投稿に_編集で自分へのメンションが足されたら_見えたときに1回だけ既読にする', async () => {
  fakeLayout()
  const mention = {
    mentions: [{ userId: 1, username: 'alice' }],
    editedAt: '2026-12-27T01:05:00Z',
  }
  // 5件のうち、下の3件だけが見える
  const posts = [1, 2, 3, 4, 5].map((seq) => post(seq, seq === 1 ? mention : {}))
  const api = server(page(posts, { readSeq: 5 })).on('PUT /api/activity/40/read', { status: 204 })
  renderApp('/w/7/c/70')
  await screen.findByText('5番の投稿')
  lastStomp().connected()
  const marked = () => api.calls.filter((c) => /activity\/\d+\/read/.test(c.path))
  expect(marked()).toEqual([])

  lastStomp().message('post.changed', changed(70, post(4, { ...mention, changeSeq: 6 })))
  await waitFor(() => expect(marked().map((c) => c.path)).toEqual(['/api/activity/40/read']))
  lastStomp().message('post.changed', changed(70, post(7)))
  await screen.findByText('7番の投稿')
  expect(marked()).toHaveLength(1)
})
