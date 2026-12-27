import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import type { Post, PostPage } from '../lib/api/client'
import { signOut } from '../lib/auth'
import { clearCookies, fakeApi, problem, type FakeCall, type FakeResponse } from '../test/fakeApi'
import { lastStomp } from '../test/fakeStomp'
import { renderApp } from '../test/renderApp'

// S-20 の投稿の一覧と入力欄（docs/screens.md 3.2・3.3・S-20）

const ALICE = { id: 1, username: 'alice', displayName: 'アリス', statusText: '', avatarUrl: null }
const USERS = {
  '1': { displayName: 'アリス', avatarUrl: null, deleted: false },
  '2': { displayName: 'ボブ', avatarUrl: null, deleted: false },
}
const POSTS = '/api/conversations/70/posts'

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

function page(posts: Post[], overrides: Partial<PostPage> = {}): FakeResponse {
  return {
    status: 200,
    body: {
      posts,
      users: USERS,
      lastSeq: posts.at(-1)?.seq ?? 0,
      hasBefore: false,
      hasAfter: false,
      ...overrides,
    },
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

function server(posts: Post[] = []) {
  const channels = [channel(70, 'general'), channel(71, 'design')]
  return fakeApi()
    .on('GET /api/me', { status: 200, body: ALICE })
    .on('GET /api/workspaces', {
      status: 200,
      body: [{ id: 7, name: '開発', role: 'member', generalChannelId: 70 }],
    })
    .on('GET /api/workspaces/7/channels', { status: 200, body: channels })
    .on('GET /api/workspaces/7/sidebar', { status: 200, body: { channels, dms: [], users: {} } })
    .on(`GET ${POSTS}`, page(posts))
    .on('GET /api/conversations/71/posts', page([]))
}

/** 投稿を受け付けて、次の番号を振るサーバー */
function accepts(api: ReturnType<typeof server>, firstSeq: number) {
  let seq = firstSeq
  api.on(`POST ${POSTS}`, (call: FakeCall) => {
    const { body } = call.body as { body: string }
    const created = post(seq++, { authorId: 1, body })
    return { status: 201, body: { post: created, users: USERS } }
  })
}

const log = () => screen.getByRole('log', { name: '投稿' })
const bodies = () =>
  within(log())
    .queryAllByTestId('post-body')
    .map((e) => e.textContent)
const input = () => screen.getByRole('textbox', { name: 'メッセージを入力' })
const sent = (api: ReturnType<typeof server>) =>
  api.calls.filter((c) => c.method === 'POST' && c.path === POSTS).map((c) => c.body)

async function open(api: ReturnType<typeof server>) {
  const app = renderApp('/w/7/c/70')
  await screen.findByRole('log', { name: '投稿' })
  lastStomp().connected()
  return { api, ...app }
}

function arrives(changed: Post) {
  lastStomp().message('post.changed', {
    conversationId: changed.conversationId,
    changeSeq: changed.changeSeq,
    post: changed,
    users: USERS,
  })
}

beforeEach(() => {
  clearCookies()
  localStorage.clear()
  document.cookie = 'XSRF-TOKEN=t; path=/'
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-27T03:00:00Z') })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('投稿の一覧', () => {
  test('AC-F30-5 サーバーの順に_名前・時刻・本文を出し_日付が変わるところに線を入れる', async () => {
    await open(
      server([
        post(1, { createdAt: '2026-12-26T14:59:00Z' }),
        post(2, { createdAt: '2026-12-26T15:00:00Z', authorId: 1, body: '1行目\n2行目' }),
        post(3),
      ]),
    )

    expect(bodies()).toEqual(['1番の投稿', '1行目\n2行目', '3番の投稿'])
    const posts = within(log()).getAllByRole('article')
    expect(within(posts[1]).getByText('アリス')).toBeInTheDocument()
    const time = within(posts[1]).getByText('00:00')
    expect(time).toHaveAttribute('title', '2026年12月27日 00:00')
    expect(
      within(log())
        .getAllByRole('separator')
        .map((s) => s.getAttribute('aria-label')),
    ).toEqual(['12月26日', '12月27日'])
    expect(within(log()).getByText('# general の始まりです')).toBeInTheDocument()
  })

  test('投稿がなければ_始まりと_最初の投稿を促す文を出す', async () => {
    await open(server())

    expect(within(log()).getByText('# general の始まりです')).toBeInTheDocument()
    expect(within(log()).getByText(/最初のメッセージを送りましょう/)).toBeInTheDocument()
  })

  test('消えた投稿は_本文の代わりに_削除されたことを出す', async () => {
    await open(server([post(1, { body: null, deletedAt: '2026-12-27T01:03:00Z', replyCount: 1 })]))

    expect(within(log()).getByText('この投稿は削除されました')).toBeInTheDocument()
  })

  test('読めなければ理由ともう一度試すを出し_見出しは使え_押すと読み直す', async () => {
    const api = server().on(`GET ${POSTS}`, problem(503, 'UNAVAILABLE'))
    const { user } = renderApp('/w/7/c/70')

    expect(await screen.findByRole('alert')).toHaveTextContent('しばらくしてからやり直してください')
    expect(screen.getByRole('heading', { level: 1, name: '# general' })).toBeInTheDocument()
    api.on(`GET ${POSTS}`, page([post(1)]))
    await user.click(screen.getByRole('button', { name: 'もう一度試す' }))

    await waitFor(() => expect(bodies()).toEqual(['1番の投稿']))
  })

  test('チャンネルを移ると_そのチャンネルの投稿に替わる', async () => {
    const { navigate } = await open(server([post(1)]))
    await waitFor(() => expect(bodies()).toEqual(['1番の投稿']))

    navigate('/w/7/c/71')

    expect(await screen.findByText('# design の始まりです')).toBeInTheDocument()
    expect(bodies()).toEqual([])
  })
})

describe('届いた投稿', () => {
  test('AC-F30-1 開いているチャンネルの投稿は_読み直さずに出し_ほかのチャンネルのものは出さない', async () => {
    const { api } = await open(server([post(1)]))

    arrives(post(2))
    arrives(post(3, { conversationId: 71, body: 'よそ' }))

    expect(bodies()).toEqual(['1番の投稿', '2番の投稿'])
    expect(api.calls.filter((c) => c.path === POSTS)).toHaveLength(1)
  })

  test('AC-F40-1 つながったら差分を取り_つなぐ前の投稿を補う', async () => {
    const { api } = await open(server([post(1)]))
    api.on('GET /api/conversations/70/changes?since=1', {
      status: 200,
      body: { tooMany: false, posts: [post(2)], users: USERS, lastSeq: 2 },
    })

    lastStomp().ready()

    await waitFor(() => expect(bodies()).toEqual(['1番の投稿', '2番の投稿']))
  })
})

describe('入力欄', () => {
  test('AC-F30-3 Enter で送って欄を空にし_すぐ出し_Shift + Enter では改行する', async () => {
    const { api, user } = await open(server([post(1)]))
    accepts(api, 2)

    await user.type(input(), 'こんにちは{Shift>}{Enter}{/Shift}2行目')
    expect(sent(api)).toEqual([])
    await user.keyboard('{Enter}')

    expect(input()).toHaveValue('')
    expect(input()).toHaveFocus()
    await waitFor(() =>
      expect(sent(api)).toEqual([
        {
          clientPostId: expect.stringMatching(/^[0-9a-f-]{36}$/),
          parentId: null,
          attachmentIds: [],
          body: 'こんにちは\n2行目',
        },
      ]),
    )
    await waitFor(() => expect(bodies()).toEqual(['1番の投稿', 'こんにちは\n2行目']))
    expect(screen.queryByText('送信中…')).not.toBeInTheDocument()
  })

  test.each([
    { name: '変換中', init: { isComposing: true } },
    { name: '変換を決めた直後（Safari）', init: { keyCode: 229 } },
  ])('AC-F30-3 $name の Enter では送らない', async ({ init }) => {
    const { api, user } = await open(server())
    accepts(api, 1)
    await user.type(input(), 'へんかん')

    fireEvent.keyDown(input(), { key: 'Enter', ...init })
    expect(input()).toHaveValue('へんかん')
    expect(sent(api)).toEqual([])

    fireEvent.keyDown(input(), { key: 'Enter', keyCode: 13 })
    await waitFor(() => expect(sent(api)).toHaveLength(1))
  })

  test('AC-F30-2 空白だけでは送れず_残りが200文字を切ったら数を出し_4,001文字では送れない', async () => {
    const { api, user } = await open(server())
    accepts(api, 1)
    const button = screen.getByRole('button', { name: '送信' })
    expect(button).toBeDisabled()
    await user.type(input(), '  {Enter}')
    expect(button).toBeDisabled()

    fireEvent.change(input(), { target: { value: 'あ'.repeat(3800) } })
    expect(screen.queryByText(/残り/)).not.toBeInTheDocument()
    fireEvent.change(input(), { target: { value: 'あ'.repeat(3801) } })
    expect(screen.getByText('残り199文字')).toBeInTheDocument()

    fireEvent.change(input(), { target: { value: 'あ'.repeat(4001) } })
    expect(screen.getByText('1文字多すぎます')).toBeInTheDocument()
    expect(button).toBeDisabled()
    await user.type(input(), '{Enter}')
    expect(input()).toHaveValue('あ'.repeat(4001))
    expect(sent(api)).toEqual([])

    fireEvent.change(input(), { target: { value: 'あ'.repeat(4000) } })
    await user.click(button)
    await waitFor(() => expect(sent(api)).toHaveLength(1))
    expect(input()).toHaveFocus()
  })

  test('書いている途中に投稿が届いても_入力欄を作り直さない（日本語の変換が切れないように）', async () => {
    const { user } = await open(server([post(1)]))
    await user.type(input(), 'かきかけ')
    const before = input()

    arrives(post(2))

    expect(input()).toBe(before)
    expect(input()).toHaveValue('かきかけ')
    expect(input()).toHaveFocus()
  })

  test('チャンネルを移ると_書きかけを持ち込まない', async () => {
    const { user, navigate } = await open(server())
    await user.type(input(), 'かきかけ')

    navigate('/w/7/c/71')

    await screen.findByText('# design の始まりです')
    expect(input()).toHaveValue('')
  })
})

test('別のワークスペースの general へ移っても_投稿と書きかけを持ち込まない', async () => {
  const api = server([post(1)]).on('GET /api/workspaces', {
    status: 200,
    body: [
      { id: 7, name: '開発', role: 'member', generalChannelId: 70 },
      { id: 8, name: '営業', role: 'member', generalChannelId: 80 },
    ],
  })
  const { user, navigate } = await open(api)
  await user.type(input(), 'かきかけ')

  navigate('/w/8/c/80')

  await waitFor(() => expect(bodies()).toEqual([]))
  expect(input()).toHaveValue('')
})

describe('送信中と失敗', () => {
  /** 応答を、テストが決めた時に返すサーバー */
  function holds(api: ReturnType<typeof server>) {
    const responses: ((response: FakeResponse) => void)[] = []
    api.on(`POST ${POSTS}`, () => new Promise<FakeResponse>((resolve) => responses.push(resolve)))
    return responses
  }
  const created = (p: Post): FakeResponse => ({ status: 201, body: { post: p, users: USERS } })

  test('送信中も出し_知らせが応答より先に届いても_二重に出さない', async () => {
    const { api, user } = await open(server([post(1)]))
    const responses = holds(api)

    await user.type(input(), 'はい{Enter}')
    expect(await screen.findByText('送信中…')).toBeInTheDocument()
    expect(bodies()).toEqual(['1番の投稿', 'はい'])

    const mine = post(2, { authorId: 1, body: 'はい' })
    arrives(mine)
    expect(bodies()).toEqual(['1番の投稿', 'はい'])
    act(() => responses[0](created(mine)))
    await waitFor(() => expect(screen.queryByText('送信中…')).not.toBeInTheDocument())
    expect(bodies()).toEqual(['1番の投稿', 'はい'])
  })

  test('前に送った同じ文があっても_送信中のものを出す', async () => {
    const { api, user } = await open(server([post(1, { authorId: 1, body: 'はい' })]))
    holds(api)

    await user.type(input(), 'はい{Enter}')

    expect(await screen.findByText('送信中…')).toBeInTheDocument()
    expect(bodies()).toEqual(['はい', 'はい'])
  })

  test('続けて送ると_書いた順に1件ずつ送る', async () => {
    const { api, user } = await open(server())
    const responses = holds(api)

    await user.type(input(), 'A{Enter}B{Enter}')
    await waitFor(() => expect(sent(api)).toHaveLength(1))
    expect(bodies()).toEqual(['A', 'B'])
    act(() => responses[0](created(post(1, { authorId: 1, body: 'A' }))))

    await waitFor(() =>
      expect(sent(api).map((b) => (b as { body: string }).body)).toEqual(['A', 'B']),
    )
    act(() => responses[1](created(post(2, { authorId: 1, body: 'B' }))))
    await waitFor(() => expect(screen.queryByText('送信中…')).not.toBeInTheDocument())
    expect(bodies()).toEqual(['A', 'B'])
  })

  test('同じ文を続けて送っても_1件目が届いたことで2件目が隠れない', async () => {
    const { api, user } = await open(server())
    const responses = holds(api)
    await user.type(input(), 'はい{Enter}はい{Enter}')
    await waitFor(() => expect(sent(api)).toHaveLength(1))

    act(() => responses[0](created(post(1, { authorId: 1, body: 'はい' }))))

    await waitFor(() => expect(sent(api)).toHaveLength(2))
    expect(bodies()).toEqual(['はい', 'はい'])
    expect(screen.getAllByText('送信中…')).toHaveLength(1)
  })

  test('AC-F30-4 失敗したら残り_送り直すと_同じ clientPostId で送る', async () => {
    const { api, user } = await open(server([post(1)]))
    api.on(`POST ${POSTS}`, () => {
      throw new TypeError('offline')
    })
    await user.type(input(), 'だめ{Enter}')

    expect(await screen.findByText('送信できませんでした')).toBeInTheDocument()
    expect(bodies()).toEqual(['1番の投稿', 'だめ'])
    accepts(api, 2)
    await user.click(screen.getByRole('button', { name: '送り直す' }))

    await waitFor(() => expect(screen.queryByText('送信できませんでした')).not.toBeInTheDocument())
    await waitFor(() => expect(screen.queryByText('送信中…')).not.toBeInTheDocument())
    expect(bodies()).toEqual(['1番の投稿', 'だめ'])
    const [first, second] = sent(api)
    expect(second).toEqual(first)
  })

  test('AC-F30-4 応答だけが失われた投稿を送り直している間も_一覧の同じ投稿と二重に出さない', async () => {
    const { api, user } = await open(server())
    api.on(`POST ${POSTS}`, problem(503, 'UNAVAILABLE'))
    await user.type(input(), 'はい{Enter}')
    await screen.findByText('送信できませんでした')
    arrives(post(1, { authorId: 1, body: 'はい' }))

    holds(api)
    await user.click(screen.getByRole('button', { name: '送り直す' }))

    await waitFor(() => expect(sent(api)).toHaveLength(2))
    expect(bodies()).toEqual(['はい'])
  })

  test('送れた投稿の記録は残さない（送るたびに増え続けないように）', async () => {
    const { api, user, queryClient } = await open(server())
    accepts(api, 1)

    await user.type(input(), 'A{Enter}B{Enter}')

    await waitFor(() => expect(sent(api)).toHaveLength(2))
    await waitFor(() => expect(queryClient.getMutationCache().getAll()).toEqual([]))
    expect(bodies()).toEqual(['A', 'B'])
  })

  test('取り消すと_消える', async () => {
    const { api, user } = await open(server())
    api.on(`POST ${POSTS}`, problem(503, 'UNAVAILABLE'))
    await user.type(input(), 'やめる{Enter}')

    await user.click(await screen.findByRole('button', { name: '取り消す' }))

    expect(bodies()).toEqual([])
    expect(sent(api)).toHaveLength(1)
    expect(input()).toHaveFocus()
  })

  test('AC-F30-4 失敗した投稿は_ほかのチャンネルへ行って戻っても残り_そちらには出ない', async () => {
    const { api, user, navigate } = await open(server())
    api.on(`POST ${POSTS}`, problem(503, 'UNAVAILABLE'))
    await user.type(input(), 'のこる{Enter}')
    await screen.findByText('送信できませんでした')

    navigate('/w/7/c/71')
    await screen.findByText('# design の始まりです')
    expect(screen.queryByText('のこる')).not.toBeInTheDocument()
    navigate('/w/7/c/70')

    expect(await screen.findByText('のこる')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '送り直す' })).toBeInTheDocument()
  })

  test('ログアウトしたら_送れていない投稿を捨てる（同じブラウザの別の人に見せない）', async () => {
    const { api, user, queryClient } = await open(server())
    api.on(`POST ${POSTS}`, problem(503, 'UNAVAILABLE'))
    await user.type(input(), 'ひみつ{Enter}')
    await screen.findByText('送信できませんでした')

    act(() => signOut(queryClient, 'logout'))

    await screen.findByRole('heading', { level: 1, name: 'ログイン' })
    expect(
      queryClient
        .getMutationCache()
        .getAll()
        .map((m) => JSON.stringify(m.state.variables ?? '')),
    ).not.toContainEqual(expect.stringContaining('ひみつ'))
  })
})

describe('スクロール', () => {
  /** jsdom は大きさを計算しないので、1件 100px・枠 300px とみなす */
  function layout() {
    const element = log()
    let top = 0
    const count = () => within(element).queryAllByTestId('post-body').length
    Object.defineProperties(element, {
      clientHeight: { configurable: true, get: () => 300 },
      scrollHeight: { configurable: true, get: () => count() * 100 },
      scrollTop: {
        configurable: true,
        get: () => top,
        set: (value: number) => {
          top = Math.max(0, Math.min(value, count() * 100 - 300))
        },
      },
    })
    vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockImplementation(function (
      this: HTMLElement,
    ) {
      return [...element.querySelectorAll('article')].indexOf(this) * 100
    })
    return {
      element,
      scrollTo: (value: number) => {
        element.scrollTop = value
        fireEvent.scroll(element)
      },
    }
  }
  afterEach(() => {
    vi.restoreAllMocks()
  })
  const many = (from: number, to: number) =>
    Array.from({ length: to - from + 1 }, (_, i) => post(from + i))
  const newPosts = () => screen.queryByRole('button', { name: /新しい投稿/ })

  test('下まで見ているときは_届いた投稿に付いていく', async () => {
    await open(server(many(1, 10)))
    const { element, scrollTo } = layout()
    scrollTo(700)

    arrives(post(11))

    expect(element.scrollTop).toBe(800)
    expect(newPosts()).not.toBeInTheDocument()
  })

  test('AC-F39-4 上を見ているときは位置を変えず_新しい投稿があることを出し_押すと下へ行く', async () => {
    const { user } = await open(server(many(1, 10)))
    const { element, scrollTo } = layout()
    scrollTo(400)
    expect(newPosts()).not.toBeInTheDocument()

    arrives(post(11))
    expect(element.scrollTop).toBe(400)
    await user.click(newPosts()!)

    expect(element.scrollTop).toBe(800)
    expect(newPosts()).not.toBeInTheDocument()
  })

  test('AC-F39-4 上へ動かした直後_スクロールの通知の前に投稿が届いても_下へ引き戻さない', async () => {
    await open(server(many(1, 10)))
    const { element, scrollTo } = layout()
    scrollTo(700)

    element.scrollTop = 400
    arrives(post(11))

    expect(element.scrollTop).toBe(400)
    expect(newPosts()).toBeInTheDocument()
  })

  test('自分で下まで進んだら_新しい投稿の印は消える', async () => {
    await open(server(many(1, 10)))
    const { scrollTo } = layout()
    scrollTo(400)
    arrives(post(11))
    expect(newPosts()).toBeInTheDocument()

    scrollTo(800)

    expect(newPosts()).not.toBeInTheDocument()
  })

  test('上を見ていても_自分が送ったら下へ行く', async () => {
    const { api, user } = await open(server(many(1, 10)))
    accepts(api, 11)
    const { element, scrollTo } = layout()
    scrollTo(400)

    await user.type(input(), 'はい{Enter}')

    await waitFor(() => expect(element.scrollTop).toBe(800))
  })

  test('AC-F39-1 AC-F39-2 上へ進むと続きを読み_見ていた投稿の位置はずれず_最初まで読むと始まりを出す', async () => {
    const api = server()
      .on(`GET ${POSTS}`, page(many(51, 100), { hasBefore: true }))
      .on(`GET ${POSTS}?before=51`, page(many(1, 50), { lastSeq: 100 }))
    await open(api)
    expect(screen.queryByText('# general の始まりです')).not.toBeInTheDocument()
    const { element, scrollTo } = layout()

    scrollTo(1000)
    expect(api.calls.some((c) => c.path.includes('before'))).toBe(false)
    scrollTo(120)

    await waitFor(() => expect(bodies()).toHaveLength(100))
    expect(bodies()).toEqual(many(1, 100).map((p) => p.body))
    expect(element.scrollTop).toBe(120 + 5000)
    expect(screen.getByText('# general の始まりです')).toBeInTheDocument()
  })

  test('読んだ分で枠が埋まらなければ_スクロールしなくても続きを読む', async () => {
    const api = server()
      .on(`GET ${POSTS}`, page(many(51, 52), { hasBefore: true }))
      .on(`GET ${POSTS}?before=51`, page(many(41, 50), { hasBefore: true, lastSeq: 53 }))
    await open(api)
    layout()

    arrives(post(53))

    await waitFor(() => expect(bodies()).toHaveLength(13))
    // 埋まったら止まる
    expect(api.calls.filter((c) => c.path.includes('before'))).toHaveLength(1)
  })

  test('続きを読めなければ_理由ともう一度試すを出し_押すまで取り直さない', async () => {
    const api = server()
      .on(`GET ${POSTS}`, page(many(51, 60), { hasBefore: true }))
      .on(`GET ${POSTS}?before=51`, problem(503, 'UNAVAILABLE'))
    const { user } = await open(api)
    const { scrollTo } = layout()
    scrollTo(0)

    expect(await screen.findByText(/続きを読めませんでした/)).toBeInTheDocument()
    scrollTo(10)
    scrollTo(0)
    expect(api.calls.filter((c) => c.path.includes('before'))).toHaveLength(1)

    api.on(`GET ${POSTS}?before=51`, page(many(49, 50), { lastSeq: 60 }))
    await user.click(screen.getByRole('button', { name: 'もう一度試す' }))
    await waitFor(() => expect(bodies()).toHaveLength(12))
  })
})
