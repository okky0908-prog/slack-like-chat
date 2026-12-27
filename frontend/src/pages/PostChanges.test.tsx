import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import type { Post } from '../lib/api/client'
import { clearCookies, fakeApi, problem } from '../test/fakeApi'
import { lastStomp } from '../test/fakeStomp'
import { renderApp } from '../test/renderApp'

// 投稿の編集と削除（docs/screens.md 3.2・D-05、docs/features.md F-32・F-41）

const USERS = {
  '1': { displayName: 'アリス', avatarUrl: null, deleted: false },
  '2': { displayName: 'ボブ', avatarUrl: null, deleted: false },
}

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

const EDITED = { editedAt: '2026-12-27T02:00:00Z' }
const DELETED = { body: null, deletedAt: '2026-12-27T02:00:00Z' }

function server(posts: Post[], role: 'owner' | 'member' = 'member') {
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
      body: [{ id: 7, name: '開発', role, generalChannelId: 70 }],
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

async function open(api: ReturnType<typeof server>) {
  const app = renderApp('/w/7/c/70')
  await screen.findByRole('log', { name: '投稿' })
  lastStomp().connected()
  return { api, ...app }
}

function arrives(changed: Post) {
  lastStomp().message('post.changed', {
    conversationId: 70,
    changeSeq: changed.changeSeq,
    post: changed,
    users: USERS,
  })
}

const log = () => screen.getByRole('log', { name: '投稿' })
const item = (index: number) => within(within(log()).getAllByRole('article')[index])
const bodies = () =>
  within(log())
    .queryAllByTestId('post-body')
    .map((e) => e.textContent)
/** 投稿の操作のボタン（名前のボタンのほか） */
const operations = (index: number) =>
  item(index)
    .getAllByRole('button')
    .map((e) => e.textContent)
    .filter((text) => text !== 'アリス' && text !== 'ボブ')
const editor = () => screen.getByRole('textbox', { name: 'メッセージを編集' })
const requests = (api: ReturnType<typeof server>, method: string) =>
  api.calls.filter((c) => c.method === method).map((c) => [c.path, c.body])

beforeEach(() => {
  clearCookies()
  localStorage.clear()
  document.cookie = 'XSRF-TOKEN=t; path=/'
})
afterEach(() => vi.unstubAllGlobals())

describe('操作のボタン', () => {
  const posts = [post(1), post(2, { authorId: 2 }), post(3, { ...DELETED, replyCount: 1 })]

  test('AC-F32-4 メンバーには_自分の投稿だけに_編集と削除を出す', async () => {
    await open(server(posts))

    expect(item(0).getByRole('button', { name: '編集' })).toBeInTheDocument()
    expect(item(0).getByRole('button', { name: '削除' })).toBeInTheDocument()
    expect(operations(1)).toEqual(['リアクション', '返信する', 'ここから未読にする', '…'])
    // 消えた投稿は、返信を読むだけ
    expect(operations(2)).toEqual(['返信 1件'])
  })

  test('AC-F41-1 AC-F41-2 オーナーには_他人の投稿の削除も出すが_編集は出さない', async () => {
    await open(server(posts, 'owner'))

    expect(item(1).getByRole('button', { name: '削除' })).toBeInTheDocument()
    expect(item(1).queryByRole('button', { name: '編集' })).not.toBeInTheDocument()
    expect(operations(2)).toEqual(['返信 1件'])
  })

  test('マウスのない端末のための「…」で_操作を開いて閉じられる', async () => {
    const { user } = await open(server(posts))
    const more = item(0).getByRole('button', { name: '投稿の操作' })
    expect(more).toHaveAttribute('aria-expanded', 'false')

    await user.click(more)
    expect(more).toHaveAttribute('aria-expanded', 'true')
    await user.click(more)
    expect(more).toHaveAttribute('aria-expanded', 'false')
  })
})

describe('編集', () => {
  test('AC-F32-1 保存すると_本文が変わって（編集済み）が付き_編集のボタンへ戻る', async () => {
    const { api, user } = await open(server([post(1), post(2)]))
    api.on('PATCH /api/posts/10', {
      status: 200,
      body: { post: post(1, { changeSeq: 3, body: '直した\n2行目', ...EDITED }), users: USERS },
    })
    expect(screen.queryByText('（編集済み）')).not.toBeInTheDocument()

    await user.click(item(0).getByRole('button', { name: '編集' }))
    expect(editor()).toHaveValue('1番の投稿')
    expect(editor()).toHaveFocus()
    await user.clear(editor())
    await user.type(editor(), '直した{Shift>}{Enter}{/Shift}2行目')
    expect(requests(api, 'PATCH')).toEqual([])
    await user.click(screen.getByRole('button', { name: '保存' }))

    await waitFor(() => expect(bodies()).toEqual(['直した\n2行目', '2番の投稿']))
    expect(item(0).getByText('（編集済み）')).toBeInTheDocument()
    expect(item(1).queryByText('（編集済み）')).not.toBeInTheDocument()
    expect(requests(api, 'PATCH')).toEqual([['/api/posts/10', { body: '直した\n2行目' }]])
    expect(item(0).getByRole('button', { name: '編集' })).toHaveFocus()
  })

  test('AC-F32-1 ほかの人の編集が届くと_その場で変わる', async () => {
    await open(server([post(1, { authorId: 2 })]))

    arrives(post(1, { authorId: 2, changeSeq: 2, body: '直した', ...EDITED }))

    expect(bodies()).toEqual(['直した'])
    expect(item(0).getByText('（編集済み）')).toBeInTheDocument()
  })

  test('Enter で保存し_変換中の Enter では保存しない', async () => {
    const { api, user } = await open(server([post(1)]))
    await user.click(item(0).getByRole('button', { name: '編集' }))
    await user.type(editor(), 'です')

    fireEvent.keyDown(editor(), { key: 'Enter', isComposing: true })
    expect(requests(api, 'PATCH')).toEqual([])
    await user.keyboard('{Enter}')

    await waitFor(() =>
      expect(requests(api, 'PATCH')).toEqual([['/api/posts/10', { body: '1番の投稿です' }]]),
    )
  })

  test.each([
    { name: 'Esc', press: '{Escape}' },
    { name: '「やめる」', press: null },
  ])('$name でやめると_送らずに元の本文に戻る', async ({ press }) => {
    const { api, user } = await open(server([post(1)]))
    await user.click(item(0).getByRole('button', { name: '編集' }))
    await user.type(editor(), '途中')
    // 変換をやめる Esc では、編集をやめない
    fireEvent.keyDown(editor(), { key: 'Escape', isComposing: true })
    expect(editor()).toHaveValue('1番の投稿途中')

    await (press === null
      ? user.click(screen.getByRole('button', { name: 'やめる' }))
      : user.keyboard(press))

    expect(bodies()).toEqual(['1番の投稿'])
    expect(requests(api, 'PATCH')).toEqual([])
    expect(item(0).getByRole('button', { name: '編集' })).toHaveFocus()
  })

  test('本文を変えずに保存すると_送らずに閉じる', async () => {
    const { api, user } = await open(server([post(1)]))
    await user.click(item(0).getByRole('button', { name: '編集' }))

    await user.keyboard('{Enter}')

    expect(bodies()).toEqual(['1番の投稿'])
    expect(requests(api, 'PATCH')).toEqual([])
  })

  test('AC-F32-1 空白だけと4,001文字では保存できない', async () => {
    const { api, user } = await open(server([post(1)]))
    await user.click(item(0).getByRole('button', { name: '編集' }))

    fireEvent.change(editor(), { target: { value: ' \n' } })
    expect(screen.getByRole('button', { name: '保存' })).toBeDisabled()
    fireEvent.change(editor(), { target: { value: 'あ'.repeat(4001) } })
    expect(screen.getByText('1文字多すぎます')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '保存' })).toBeDisabled()
    await user.type(editor(), '{Enter}')

    expect(editor()).toHaveValue('あ'.repeat(4001))
    expect(requests(api, 'PATCH')).toEqual([])
  })

  test('AC-F32-5 編集の途中で投稿が消えても_書いたものは残り_保存すると消えたことが分かる', async () => {
    const { api, user } = await open(server([post(1), post(2), post(3)]))
    await user.click(item(1).getByRole('button', { name: '編集' }))
    await user.type(editor(), 'に追記')

    arrives(post(2, { changeSeq: 4, ...DELETED }))
    expect(editor()).toHaveValue('2番の投稿に追記')
    // 元の場所に残る
    expect(item(1).getByRole('textbox')).toBe(editor())
    api.on('PATCH /api/posts/20', problem(404, 'NOT_FOUND'))
    await user.keyboard('{Enter}')

    expect(await screen.findByRole('alert')).toHaveTextContent('この投稿はもうありません')
    expect(editor()).toHaveValue('2番の投稿に追記')
    await user.click(screen.getByRole('button', { name: 'やめる' }))
    expect(bodies()).toEqual(['1番の投稿', '3番の投稿'])
    expect(screen.getByRole('textbox', { name: 'メッセージを入力' })).toHaveFocus()
  })

  test('保存に失敗すると_理由を出して_書いたものを残し_もう一度保存できる', async () => {
    const { api, user } = await open(server([post(1)]))
    api.on('PATCH /api/posts/10', problem(503, 'UNAVAILABLE'))
    await user.click(item(0).getByRole('button', { name: '編集' }))
    await user.type(editor(), 'です{Enter}')
    expect(await screen.findByRole('alert')).toHaveTextContent('しばらくしてからやり直してください')
    expect(editor()).toHaveValue('1番の投稿です')

    api.on('PATCH /api/posts/10', {
      status: 200,
      body: { post: post(1, { changeSeq: 2, body: '1番の投稿です', ...EDITED }), users: USERS },
    })
    await user.click(screen.getByRole('button', { name: '保存' }))

    await waitFor(() => expect(bodies()).toEqual(['1番の投稿です']))
  })

  test('2つの投稿を同時に編集しても_書いたものが混ざらない', async () => {
    const { user } = await open(server([post(1), post(2)]))
    await user.click(item(0).getByRole('button', { name: '編集' }))
    await user.type(editor(), 'A')
    await user.click(item(1).getByRole('button', { name: '編集' }))

    expect(item(0).getByRole('textbox')).toHaveValue('1番の投稿A')
    expect(item(1).getByRole('textbox')).toHaveValue('2番の投稿')
    await user.keyboard('{Escape}')
    expect(item(0).getByRole('textbox')).toHaveValue('1番の投稿A')
  })
})

describe('削除', () => {
  const dialog = () => screen.getByRole('dialog', { name: '投稿を削除' })

  test('AC-F32-2 元に戻せないことを示して確かめ_削除すると一覧から消え_見出しへ移る', async () => {
    const { api, user } = await open(server([post(1), post(2)]))
    api.on('DELETE /api/posts/10', {
      status: 200,
      body: { post: post(1, { changeSeq: 3, ...DELETED }), users: USERS },
    })

    await user.click(item(0).getByRole('button', { name: '削除' }))
    expect(dialog()).toHaveTextContent('元に戻せません')
    expect(dialog()).toHaveTextContent('1番の投稿')
    expect(within(dialog()).getByRole('button', { name: 'やめる' })).toHaveFocus()
    expect(requests(api, 'DELETE')).toEqual([])
    await user.click(within(dialog()).getByRole('button', { name: '削除する' }))

    await waitFor(() => expect(bodies()).toEqual(['2番の投稿']))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(requests(api, 'DELETE')).toEqual([['/api/posts/10', undefined]])
    expect(screen.getByRole('heading', { level: 1 })).toHaveFocus()
  })

  test('やめると_何も消さずに_削除のボタンへ戻る', async () => {
    const { api, user } = await open(server([post(1)]))
    await user.click(item(0).getByRole('button', { name: '削除' }))

    await user.click(within(dialog()).getByRole('button', { name: 'やめる' }))

    expect(bodies()).toEqual(['1番の投稿'])
    expect(requests(api, 'DELETE')).toEqual([])
    expect(item(0).getByRole('button', { name: '削除' })).toHaveFocus()
  })

  test('AC-F32-2 AC-F32-3 ほかの人の削除が届くと消え_返信があれば決まりの文に変わる', async () => {
    await open(server([post(1, { authorId: 2 }), post(2, { authorId: 2 }), post(3)]))

    arrives(post(1, { authorId: 2, changeSeq: 4, ...DELETED }))
    arrives(post(2, { authorId: 2, changeSeq: 5, replyCount: 1, ...DELETED }))

    expect(bodies()).toEqual(['3番の投稿'])
    expect(within(log()).getAllByText('この投稿は削除されました')).toHaveLength(1)
  })

  test.each([
    { error: problem(404, 'NOT_FOUND'), message: 'この投稿はもうありません' },
    { error: problem(403, 'FORBIDDEN'), message: 'オーナーではなくなったため、できませんでした' },
    { error: problem(503, 'UNAVAILABLE'), message: 'しばらくしてからやり直してください' },
  ])('削除できなければ理由を出す：$message', async ({ error, message }) => {
    const { api, user } = await open(server([post(1, { authorId: 2 })], 'owner'))
    api.on('DELETE /api/posts/10', error)
    await user.click(item(0).getByRole('button', { name: '削除' }))

    await user.click(within(dialog()).getByRole('button', { name: '削除する' }))

    expect(await within(dialog()).findByRole('alert')).toHaveTextContent(message)
    expect(bodies()).toEqual(['1番の投稿'])
  })
})
