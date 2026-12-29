import { act, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import type { Post, SidebarDm } from '../lib/api/client'
import { clearCookies, fakeApi, problem, type FakeCall } from '../test/fakeApi'
import { lastStomp } from '../test/fakeStomp'
import { renderApp } from '../test/renderApp'

// S-21 DM・サイドバーの DM・D-08 人の紹介（docs/screens.md、docs/features.md F-31）

const ALICE = { id: 1, username: 'alice', displayName: 'アリス', statusText: '', avatarUrl: null }
const BOB = {
  id: 2,
  username: 'bob',
  displayName: 'ボブ',
  statusText: '会議中',
  avatarUrl: null,
  role: 'member',
}
const USERS = {
  '1': { displayName: 'アリス', avatarUrl: null, deleted: false },
  '2': { displayName: 'ボブ', avatarUrl: null, deleted: false },
  '3': { displayName: 'キャロル', avatarUrl: null, deleted: false },
}

function post(seq: number, overrides: Partial<Post> = {}): Post {
  return {
    id: seq * 10,
    conversationId: 80,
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

const DM = {
  conversationId: 80,
  workspaceId: 7,
  partnerId: 2,
  partnerLeft: false,
  users: { '2': USERS['2'] },
}
const LISTED: SidebarDm[] = [
  {
    conversationId: 81,
    partnerId: 3,
    unreadCount: 0,
    lastPostAt: '2026-12-27T01:00:00Z',
    lastSeq: 1,
  },
  {
    conversationId: 80,
    partnerId: 2,
    unreadCount: 0,
    lastPostAt: '2026-12-27T00:00:00Z',
    lastSeq: 1,
  },
]
const GENERAL = {
  conversationId: 70,
  name: 'general',
  description: '',
  isPrivate: false,
  isGeneral: true,
  isMuted: false,
  lastSeq: 0,
  memberCount: 2,
  joined: true,
}

function server(dms: () => SidebarDm[] = () => LISTED) {
  return fakeApi()
    .on('GET /api/me', { status: 200, body: ALICE })
    .on('GET /api/workspaces', {
      status: 200,
      body: [{ id: 7, name: '開発', role: 'owner', generalChannelId: 70 }],
    })
    .on('GET /api/workspaces/7/channels', { status: 200, body: [GENERAL] })
    .on('GET /api/workspaces/7/sidebar', () => ({
      status: 200,
      body: { channels: [GENERAL], dms: dms(), users: USERS },
    }))
    .on('GET /api/workspaces/7/members', {
      status: 200,
      body: [{ ...ALICE, role: 'owner' }, BOB],
    })
    .on('GET /api/dms/80', { status: 200, body: DM })
}

function withPosts(api: ReturnType<typeof server>, posts: Post[], conversation = 80) {
  return api.on(`GET /api/conversations/${conversation}/posts`, {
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

const location = () => screen.getByTestId('location')
const listed = async () => {
  const list = await screen.findByRole('list', { name: 'ダイレクトメッセージ' })
  return within(list)
    .getAllByRole('link')
    .map((e) => e.children[1].textContent)
}
const input = () => screen.queryByRole('textbox', { name: 'メッセージを入力' })
const card = () => screen.findByRole('dialog', { name: 'ボブ' })

async function openDmScreen(api = server()) {
  const app = renderApp('/w/7/d/80')
  await screen.findByRole('log', { name: '投稿' })
  act(() => lastStomp().connected())
  return { api, ...app }
}

beforeEach(() => {
  clearCookies()
  localStorage.clear()
  document.cookie = 'XSRF-TOKEN=t; path=/'
})
afterEach(() => vi.unstubAllGlobals())

describe('S-21 DM', () => {
  test('AC-F31-1 相手の名前とステータスを見出しに出し_読んで送れる', async () => {
    const api = withPosts(server(), [post(1)])
    api.on('POST /api/conversations/80/posts', (call: FakeCall) => ({
      status: 201,
      body: {
        post: post(2, { authorId: 1, body: (call.body as { body: string }).body }),
        users: USERS,
      },
    }))
    const { user } = await openDmScreen(api)

    const heading = screen.getByRole('heading', { level: 1, name: 'ボブ' })
    expect(heading).toHaveFocus()
    expect(document.title).toBe('ボブ | 開発 | Slack風チャット')
    expect(await within(screen.getByRole('main')).findByText('会議中')).toBeInTheDocument()
    expect(screen.getByText('ボブ さんとのやり取りの始まりです')).toBeInTheDocument()
    await user.type(input()!, 'やあ{Enter}')

    await waitFor(() =>
      expect(screen.getAllByTestId('post-body').map((e) => e.textContent)).toEqual([
        '1番の投稿',
        'やあ',
      ]),
    )
    expect(
      within(screen.getByRole('list', { name: 'ダイレクトメッセージ' })).getByRole('link', {
        name: 'ボブ',
      }),
    ).toHaveAttribute('aria-current', 'page')
  })

  test('AC-F41-2 DM では_オーナーにも_相手の投稿の削除を出さない', async () => {
    await openDmScreen(withPosts(server(), [post(1), post(2, { authorId: 1 })]))

    expect(screen.getAllByRole('button', { name: '削除' })).toHaveLength(1)
  })

  test('AC-F31-4 相手がいなければ_投稿は読めて_入力欄の代わりに理由を出す', async () => {
    const api = withPosts(server(), [post(1)]).on('GET /api/dms/80', {
      status: 200,
      body: { ...DM, partnerLeft: true },
    })

    await openDmScreen(api)

    expect(screen.getByText('1番の投稿')).toBeInTheDocument()
    expect(input()).not.toBeInTheDocument()
    expect(
      screen.getByText('相手がこのワークスペースにいないため、メッセージを送れません'),
    ).toBeInTheDocument()
  })

  test('AC-F31-4 開いている間に相手がいなくなると_送ろうとしたときに理由に変わり_書いたものは残る', async () => {
    const { api, user } = await openDmScreen()
    api
      .on('POST /api/conversations/80/posts', problem(409, 'DM_PARTNER_LEFT'))
      .on('GET /api/dms/80', { status: 200, body: { ...DM, partnerLeft: true } })

    await user.type(input()!, '届かない{Enter}')

    expect(await screen.findByText(/メッセージを送れません/)).toBeInTheDocument()
    expect(input()).not.toBeInTheDocument()
    expect(screen.getByText('届かない')).toBeInTheDocument()
    expect(screen.getByText('送信できませんでした')).toBeInTheDocument()
  })

  test.each([
    { name: '見られない DM', path: '/w/7/d/99' },
    { name: '別のワークスペースの DM', path: '/w/7/d/82' },
    { name: '数字でない', path: '/w/7/d/abc' },
  ])('AC-F31-3 $name は_見つからない画面', async ({ path }) => {
    server().on('GET /api/dms/82', {
      status: 200,
      body: { ...DM, conversationId: 82, workspaceId: 8 },
    })
    renderApp(path)

    expect(await screen.findByRole('heading', { name: /見つかりません/ })).toBeInTheDocument()
  })

  test('読めなければ理由を出し_もう一度試せる', async () => {
    const api = server().on('GET /api/dms/80', problem(503, 'UNAVAILABLE'))
    const { user } = renderApp('/w/7/d/80')
    expect(await screen.findByRole('alert')).toHaveTextContent('しばらくしてからやり直してください')

    api.on('GET /api/dms/80', { status: 200, body: DM })
    await user.click(screen.getByRole('button', { name: 'もう一度試す' }))

    expect(await screen.findByRole('heading', { level: 1, name: 'ボブ' })).toBeInTheDocument()
  })

  test.each(['/w/7', '/'])('AC-F13-1 %s を開くと_最後に開いていた DM が開く', async (path) => {
    const { unmount } = await openDmScreen()
    unmount()

    renderApp(path)

    await waitFor(() => expect(location()).toHaveTextContent('/w/7/d/80'))
  })
})

describe('サイドバーの DM', () => {
  test('サーバーの順に出し_押すと開く', async () => {
    const { user } = await openDmScreen()
    server().on('GET /api/dms/81', {
      status: 200,
      body: { ...DM, conversationId: 81, partnerId: 3, users: USERS },
    })
    expect(await listed()).toEqual(['キャロル', 'ボブ'])

    await user.click(screen.getByRole('link', { name: 'キャロル' }))

    expect(await screen.findByRole('heading', { level: 1, name: 'キャロル' })).toBeInTheDocument()
  })

  test('DM がなければ_始め方を出し_メンバーの一覧へ移れる', async () => {
    server(() => [])
    const { user } = renderApp('/w/7/channels')

    // 案内の「メンバーの一覧」から、相手を選ぶ画面へ移れる
    await user.click(await screen.findByRole('link', { name: 'メンバーの一覧' }))
    expect(await screen.findByRole('heading', { name: 'メンバー', level: 1 })).toBeInTheDocument()
  })

  test('AC-F31-1 初めて DM が届くと_読み込み直さずに一覧に出て_投稿が届くと先頭に移る', async () => {
    let dms = LISTED.slice(0, 1)
    withPosts(
      server(() => dms),
      [],
      70,
    )
    renderApp('/w/7/c/70')
    await screen.findByRole('log', { name: '投稿' })
    act(() => lastStomp().connected())
    expect(await listed()).toEqual(['キャロル'])

    dms = LISTED
    act(() => lastStomp().message('conversation.added', { workspaceId: 7, conversationId: 80 }))
    await waitFor(async () => expect(await listed()).toEqual(['キャロル', 'ボブ']))

    act(() =>
      lastStomp().message('post.changed', {
        conversationId: 80,
        changeSeq: 2,
        post: post(2),
        users: USERS,
      }),
    )
    expect(await listed()).toEqual(['ボブ', 'キャロル'])
  })
})

describe('D-08 人の紹介', () => {
  test('AC-F14-3 メンバー一覧で名前を押すと紹介が出て_DM を開ける', async () => {
    const api = server().on('POST /api/workspaces/7/dms', { status: 200, body: DM })
    const { user } = renderApp('/w/7/members')
    await user.click(await screen.findByRole('button', { name: 'ボブ' }))

    const dialog = await card()
    expect(dialog).toHaveTextContent('@bob')
    expect(dialog).toHaveTextContent('会議中')
    await user.click(within(dialog).getByRole('button', { name: 'メッセージを送る' }))

    expect(await screen.findByRole('heading', { level: 1, name: 'ボブ' })).toBeInTheDocument()
    expect(location()).toHaveTextContent('/w/7/d/80')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(api.calls.filter((c) => c.method === 'POST').map((c) => c.body)).toEqual([{ userId: 2 }])
  })

  test('自分には_プロフィールの編集を出す', async () => {
    server()
    const { user } = renderApp('/w/7/members')
    await user.click(await screen.findByRole('button', { name: 'アリス' }))

    const dialog = await screen.findByRole('dialog', { name: 'アリス' })
    expect(within(dialog).getByRole('link', { name: 'プロフィールを編集' })).toHaveAttribute(
      'href',
      '/settings/profile',
    )
    expect(within(dialog).queryByRole('button', { name: 'メッセージを送る' })).toBeNull()
  })

  test('投稿の名前と_DM の見出しからも開ける', async () => {
    const { user } = await openDmScreen(withPosts(server(), [post(1)]))

    await user.click(within(screen.getByRole('article')).getByRole('button', { name: 'ボブ' }))
    expect(await card()).toHaveTextContent('@bob')
    await user.click(within(await card()).getByRole('button', { name: '閉じる' }))
    await user.click(
      within(screen.getByRole('heading', { level: 1 })).getByRole('button', { name: 'ボブ' }),
    )

    expect(await card()).toHaveTextContent('会議中')
  })

  test('いなくなった人には_名前だけを出す', async () => {
    const api = withPosts(server(), [post(1, { authorId: 3 })])
    const { user } = await openDmScreen(api)

    await user.click(screen.getByRole('button', { name: 'キャロル' }))

    const dialog = await screen.findByRole('dialog', { name: 'キャロル' })
    expect(await within(dialog).findByText(/このワークスペースにいません/)).toBeInTheDocument()
    expect(within(dialog).queryByRole('button', { name: 'メッセージを送る' })).toBeNull()
  })

  test('相手が先にいなくなっていて DM を開けなければ_理由を出す', async () => {
    server().on('POST /api/workspaces/7/dms', problem(404, 'NOT_FOUND'))
    const { user } = renderApp('/w/7/members')
    await user.click(await screen.findByRole('button', { name: 'ボブ' }))

    await user.click(within(await card()).getByRole('button', { name: 'メッセージを送る' }))

    expect(await within(await card()).findByRole('alert')).toHaveTextContent(
      'その人はもうメンバーではありません',
    )
  })
})
