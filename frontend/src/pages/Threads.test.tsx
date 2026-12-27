import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import type { Post } from '../lib/api/client'
import { clearCookies, fakeApi, problem } from '../test/fakeApi'
import { lastStomp } from '../test/fakeStomp'
import { renderApp } from '../test/renderApp'

// スレッド（docs/screens.md 2.1・S-20、docs/features.md F-33）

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

const DELETED = { body: null, deletedAt: '2026-12-27T02:00:00Z' }
/** 返信が2件ある、1番の投稿 */
const ROOT = post(1, { changeSeq: 4, replyCount: 2, lastReplyAt: '2026-12-27T01:10:00Z' })
const reply = (seq: number, overrides: Partial<Post> = {}) =>
  post(seq, { parentId: 10, body: `${seq}番の返信`, ...overrides })

const page = (posts: Post[], overrides = {}) => ({
  status: 200,
  body: { posts, users: USERS, lastSeq: 4, hasBefore: false, hasAfter: false, ...overrides },
})
const threadPage = (root: Post, replies: Post[], overrides = {}) =>
  page(replies, { root, ...overrides })

function server() {
  const channels = [70, 71].map((conversationId) => ({
    conversationId,
    name: conversationId === 70 ? 'general' : 'dev',
    description: '',
    isPrivate: false,
    isGeneral: conversationId === 70,
    isMuted: false,
    lastSeq: 0,
    memberCount: 2,
    joined: true,
  }))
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
    .on('GET /api/conversations/70/posts', page([ROOT, post(2, { authorId: 1 })]))
    .on('GET /api/posts/10/replies', threadPage(ROOT, [reply(3), reply(4)]))
}

async function open(path = '/w/7/c/70', api = server()) {
  const app = renderApp(path)
  await screen.findByRole('log', { name: '投稿' })
  lastStomp().connected()
  return { api, ...app }
}

/** スレッドを開いて、返信が出るまで待つ */
async function openThread(api = server()) {
  const app = await open('/w/7/c/70', api)
  await app.user.click(screen.getByRole('button', { name: '返信 2件' }))
  await screen.findByRole('log', { name: '返信' })
  return app
}

function arrives(changed: Post, root?: Post) {
  lastStomp().message('post.changed', {
    conversationId: 70,
    changeSeq: changed.changeSeq,
    post: changed,
    users: USERS,
    ...(root && { root }),
  })
}

const panel = () => screen.getByRole('region', { name: 'スレッド' })
const main = () => within(screen.getByRole('log', { name: '投稿' }))
const replies = () => within(screen.getByRole('log', { name: '返信' }))
const texts = (list: typeof main) =>
  list()
    .queryAllByTestId('post-body')
    .map((e) => e.textContent)
const replyInput = () => screen.getByRole('textbox', { name: '返信を入力' })
const location = () => screen.getByTestId('location').textContent

beforeEach(() => {
  clearCookies()
  localStorage.clear()
  document.cookie = 'XSRF-TOKEN=t; path=/'
})
afterEach(() => vi.unstubAllGlobals())

describe('開く・閉じる', () => {
  test('返信の数と最後の時刻が出て_押すと元の投稿と返信が出て_URL に残る', async () => {
    const { user } = await open()
    const root = within(main().getAllByRole('article')[0])
    expect(root.getByText('最後の返信 12月27日 10:10')).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'スレッド' })).not.toBeInTheDocument()

    await user.click(root.getByRole('button', { name: '返信 2件' }))

    await screen.findByRole('log', { name: '返信' })
    expect(texts(replies)).toEqual(['1番の投稿', '3番の返信', '4番の返信'])
    expect(location()).toBe('/w/7/c/70?thread=10')
    expect(replyInput()).toHaveFocus()
    // 返信の中には、返信のボタンを出さない（1段だけ）
    expect(replies().queryByRole('button', { name: '返信する' })).not.toBeInTheDocument()
    // 本体はそのまま
    expect(texts(main)).toEqual(['1番の投稿', '2番の投稿'])
  })

  test('返信のない投稿は「返信する」で開く', async () => {
    const api = server().on('GET /api/posts/20/replies', threadPage(post(2, { authorId: 1 }), []))
    const { user } = await open('/w/7/c/70', api)

    await user.click(main().getAllByRole('button', { name: '返信する' })[1])

    await screen.findByRole('log', { name: '返信' })
    expect(texts(replies)).toEqual(['2番の投稿'])
    expect(replies().getByText('まだ返信がありません')).toBeInTheDocument()
  })

  test.each([
    { name: '✕', close: null },
    { name: 'Esc', close: '{Escape}' },
  ])('$name で閉じると_開いたボタンへ戻る', async ({ close }) => {
    const { user } = await openThread()
    // 変換をやめる Esc では閉じない
    fireEvent.keyDown(replyInput(), { key: 'Escape', isComposing: true })
    expect(panel()).toBeInTheDocument()

    await (close === null
      ? user.click(screen.getByRole('button', { name: 'スレッドを閉じる' }))
      : user.keyboard(close))

    expect(screen.queryByRole('region', { name: 'スレッド' })).not.toBeInTheDocument()
    expect(location()).toBe('/w/7/c/70')
    expect(screen.getByRole('button', { name: '返信 2件' })).toHaveFocus()
  })

  test('編集をやめる Esc と_確認のダイアログの Esc では_スレッドを閉じない', async () => {
    const api = server().on(
      'GET /api/posts/10/replies',
      threadPage(ROOT, [reply(3, { authorId: 1 })]),
    )
    const { user } = await openThread(api)
    await user.click(replies().getByRole('button', { name: '編集' }))
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('textbox', { name: 'メッセージを編集' })).not.toBeInTheDocument()

    await user.click(replies().getByRole('button', { name: '削除' }))
    fireEvent.keyDown(screen.getByRole('dialog', { name: '投稿を削除' }), { key: 'Escape' })

    expect(panel()).toBeInTheDocument()
  })

  test('URL で開き直しても同じスレッドが出て_ほかのチャンネルへ移ると閉じる', async () => {
    const { user, navigate } = await open('/w/7/c/70?thread=10')
    await screen.findByRole('log', { name: '返信' })
    expect(texts(replies)).toEqual(['1番の投稿', '3番の返信', '4番の返信'])

    await user.click(screen.getByRole('link', { name: '# dev' }))
    await screen.findByRole('heading', { level: 1, name: '# dev' })
    expect(screen.queryByRole('region', { name: 'スレッド' })).not.toBeInTheDocument()

    navigate(-1)
    await screen.findByRole('log', { name: '返信' })
    expect(texts(replies)).toEqual(['1番の投稿', '3番の返信', '4番の返信'])
  })

  test.each([
    { name: 'ない・見られない', thread: problem(404, 'NOT_FOUND') },
    { name: 'ほかの会話の', thread: threadPage({ ...ROOT, conversationId: 71 }, [reply(3)]) },
  ])('$name スレッドの URL では_ないことを伝え_本体は使える', async ({ thread }) => {
    await open('/w/7/c/70?thread=10', server().on('GET /api/posts/10/replies', thread))

    expect(await within(panel()).findByRole('alert')).toHaveTextContent('このスレッドはありません')
    expect(within(panel()).queryByRole('textbox')).not.toBeInTheDocument()
    expect(within(panel()).queryByRole('button', { name: 'もう一度試す' })).toBeNull()
    expect(texts(main)).toEqual(['1番の投稿', '2番の投稿'])
  })

  test('数でない thread は_開かない', async () => {
    await open('/w/7/c/70?thread=abc')
    expect(screen.queryByRole('region', { name: 'スレッド' })).not.toBeInTheDocument()
  })
})

describe('返信する', () => {
  test('AC-F33-1 AC-F33-2 送ると_スレッドに出て_本体は返信の数だけが変わる', async () => {
    const { api, user } = await openThread()
    const sent = reply(5, { authorId: 1, body: 'いいですね' })
    api.on('POST /api/conversations/70/posts', {
      status: 201,
      body: { post: sent, root: { ...ROOT, changeSeq: 5, replyCount: 3 }, users: USERS },
    })

    await user.type(replyInput(), 'いいですね{Enter}')

    await waitFor(() => expect(texts(replies).at(-1)).toBe('いいですね'))
    // 応答は、返信を送ったスレッドに反映する。本体には、知らせで届く
    arrives(sent, { ...ROOT, changeSeq: 5, replyCount: 3 })
    await waitFor(() => expect(texts(replies)).toHaveLength(4))
    expect(replies().getByText('返信 3件')).toBeInTheDocument()
    expect(main().getByRole('button', { name: '返信 3件' })).toBeInTheDocument()
    expect(texts(main)).toEqual(['1番の投稿', '2番の投稿'])
    const call = api.calls.find((c) => c.method === 'POST')
    expect(call?.body).toMatchObject({ parentId: 10, body: 'いいですね' })
  })

  test('送れなかった返信は_スレッドだけに出て_送り直せる', async () => {
    const { api, user } = await openThread()
    api.on('POST /api/conversations/70/posts', problem(503, 'UNAVAILABLE'))

    await user.type(replyInput(), 'だめだった{Enter}')

    expect(await replies().findByText('送信できませんでした')).toBeInTheDocument()
    expect(main().queryByText('送信できませんでした')).not.toBeInTheDocument()
    expect(replies().getByRole('button', { name: '送り直す' })).toBeInTheDocument()
  })

  test('AC-F42-1 書きかけの返信は_本体と分けて残る', async () => {
    const { user } = await openThread()
    await user.type(replyInput(), 'かきかけ')
    expect(screen.getByRole('textbox', { name: 'メッセージを入力' })).toHaveValue('')
    await user.click(screen.getByRole('button', { name: 'スレッドを閉じる' }))

    await user.click(screen.getByRole('button', { name: '返信 2件' }))

    expect(replyInput()).toHaveValue('かきかけ')
  })
})

describe('届いた変化', () => {
  test('AC-F33-1 ほかの人の返信が_開いているスレッドに出て_元の投稿の数も変わる', async () => {
    await openThread()

    arrives(reply(5), { ...ROOT, changeSeq: 5, replyCount: 3 })
    // ほかのスレッドの返信は出さない
    arrives(post(6, { parentId: 20 }), post(2, { authorId: 1, changeSeq: 6, replyCount: 1 }))

    expect(texts(replies)).toEqual(['1番の投稿', '3番の返信', '4番の返信', '5番の返信'])
    expect(main().getByRole('button', { name: '返信 3件' })).toBeInTheDocument()
    expect(main().getByRole('button', { name: '返信 1件' })).toBeInTheDocument()
    expect(texts(main)).toEqual(['1番の投稿', '2番の投稿'])
  })

  test('AC-F33-3 返信が消えると_スレッドからなくなり_数が減る', async () => {
    await openThread()

    arrives(reply(4, { changeSeq: 5, ...DELETED }), { ...ROOT, changeSeq: 5, replyCount: 1 })

    expect(texts(replies)).toEqual(['1番の投稿', '3番の返信'])
    expect(main().getByRole('button', { name: '返信 1件' })).toBeInTheDocument()
  })

  test('AC-F33-4 AC-F32-3 元の投稿が消えると_返信は読めるが_書く欄は理由に変わる', async () => {
    await openThread()

    arrives({ ...ROOT, changeSeq: 5, ...DELETED })

    expect(texts(replies)).toEqual(['3番の返信', '4番の返信'])
    expect(replies().getByText('この投稿は削除されました')).toBeInTheDocument()
    expect(within(panel()).queryByRole('textbox')).not.toBeInTheDocument()
    expect(
      within(panel()).getByText('元の投稿が削除されたため、返信できません'),
    ).toBeInTheDocument()
    // 書いていた欄がなくなったので、フォーカスを失わないように見出しへ移す
    expect(within(panel()).getByRole('heading', { name: 'スレッド' })).toHaveFocus()
    // 本体からは、返信を読むためにまた開ける
    expect(main().getByRole('button', { name: '返信 2件' })).toBeInTheDocument()
  })

  test('AC-F33-4 消えたことに気づく前に送って断られたら_差分を取り直して書く欄を閉じる', async () => {
    const { api, user } = await openThread()
    api.on('POST /api/conversations/70/posts', problem(409, 'THREAD_ROOT_DELETED'))
    api.on('GET /api/conversations/70/changes?since=4', {
      status: 200,
      body: {
        tooMany: false,
        posts: [{ ...ROOT, changeSeq: 5, ...DELETED }],
        users: USERS,
        lastSeq: 5,
      },
    })

    await user.type(replyInput(), '間に合わない{Enter}')

    expect(
      await within(panel()).findByText('元の投稿が削除されたため、返信できません'),
    ).toBeInTheDocument()
    expect(replies().getByText('間に合わない')).toBeInTheDocument()
  })
})

test('AC-F39-1 返信が多ければ_上へ続きを読める', async () => {
  const api = server()
    .on('GET /api/posts/10/replies', threadPage(ROOT, [reply(4)], { hasBefore: true }))
    .on('GET /api/posts/10/replies?before=4', threadPage(ROOT, [reply(3)]))
  await openThread(api)

  fireEvent.scroll(screen.getByRole('log', { name: '返信' }))

  await waitFor(() => expect(texts(replies)).toEqual(['1番の投稿', '3番の返信', '4番の返信']))
})

test('AC-F33-3 スレッドの中でも_元の投稿と自分の返信を直せる', async () => {
  const mine = { ...ROOT, authorId: 1 }
  const { api, user } = await openThread(
    server().on(
      'GET /api/posts/10/replies',
      threadPage(mine, [reply(3), reply(4, { authorId: 1 })]),
    ),
  )
  const items = replies().getAllByRole('article')
  expect(within(items[1]).queryByRole('button', { name: '編集' })).not.toBeInTheDocument()
  api.on('PATCH /api/posts/40', {
    status: 200,
    body: {
      post: reply(4, { authorId: 1, changeSeq: 5, body: '直した返信' }),
      root: null,
      users: USERS,
    },
  })
  await user.click(within(items[2]).getByRole('button', { name: '編集' }))
  await user.type(replies().getByRole('textbox'), 'x{Enter}')
  await waitFor(() => expect(texts(replies)).toEqual(['1番の投稿', '3番の返信', '直した返信']))

  await user.click(within(items[0]).getByRole('button', { name: '編集' }))
  expect(replies().getByRole('textbox')).toHaveValue('1番の投稿')
})
