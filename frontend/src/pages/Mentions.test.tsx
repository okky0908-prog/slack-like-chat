import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import type { Post } from '../lib/api/client'
import { clearCookies, fakeApi } from '../test/fakeApi'
import { lastStomp } from '../test/fakeStomp'
import { renderApp } from '../test/renderApp'

// 本文の記法とメンション（docs/screens.md 3.2・3.3、docs/features.md F-34・F-37）

const user = (displayName: string) => ({ displayName, avatarUrl: null, deleted: false })
const USERS = { '1': user('アリス'), '2': user('ボブ'), '3': user('キャロル') }
const member = (id: number, username: string, displayName: string) => ({
  id,
  username,
  displayName,
  statusText: '',
  avatarUrl: null,
  role: 'member',
})
const MEMBERS = [
  member(1, 'alice', 'アリス'),
  member(2, 'bob_01', 'ボブ'),
  member(3, 'carol', 'キャロル'),
]

function post(seq: number, body: string, overrides: Partial<Post> = {}): Post {
  return {
    id: seq * 10,
    conversationId: 70,
    parentId: null,
    authorId: 1,
    seq,
    changeSeq: seq,
    body,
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
      memberCount: 3,
      joined: true,
    },
  ]
  const page = {
    posts,
    users: USERS,
    lastSeq: posts.at(-1)?.seq ?? 0,
    hasBefore: false,
    hasAfter: false,
  }
  return fakeApi()
    .on('GET /api/me', { status: 200, body: { ...MEMBERS[0] } })
    .on('GET /api/workspaces', {
      status: 200,
      body: [{ id: 7, name: '開発', role: 'member', generalChannelId: 70 }],
    })
    .on('GET /api/workspaces/7/channels', { status: 200, body: channels })
    .on('GET /api/workspaces/7/sidebar', { status: 200, body: { channels, dms: [], users: {} } })
    .on('GET /api/workspaces/7/members', { status: 200, body: MEMBERS })
    .on('GET /api/channels/70/members', { status: 200, body: MEMBERS })
    .on('GET /api/conversations/70/posts', { status: 200, body: page })
    .on('GET /api/conversations/72/posts', { status: 200, body: { ...page, posts: [] } })
    .on('GET /api/dms/72', {
      status: 200,
      body: {
        conversationId: 72,
        workspaceId: 7,
        partnerId: 2,
        partnerLeft: false,
        users: USERS,
      },
    })
}

async function open(posts: Post[] = [], path = '/w/7/c/70') {
  const api = server(posts)
  const app = renderApp(path)
  await screen.findByRole('log', { name: '投稿' })
  lastStomp().connected()
  return { api, ...app }
}

const input = () => screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'メッセージを入力' })
const candidates = () =>
  within(screen.getByRole('listbox', { name: 'メンションの候補' }))
    .getAllByRole('option')
    .map((e) => e.textContent)
const active = () =>
  document.getElementById(input().getAttribute('aria-activedescendant') ?? '')?.textContent

beforeEach(() => {
  clearCookies()
  localStorage.clear()
  document.cookie = 'XSRF-TOKEN=t; path=/'
})
afterEach(() => vi.unstubAllGlobals())

describe('表示', () => {
  const mentions = [
    { userId: 1, username: 'alice' },
    { userId: 2, username: 'bob_01' },
  ]

  test('AC-F34-1 AC-F37-2 記法とメンションを表示し_自分へのものを見分けられ_押すと紹介が開く', async () => {
    const app = await open([post(1, '**重要** @bob_01 と @alice と @carol', { mentions })])

    expect(screen.getByText('重要').tagName).toBe('STRONG')
    const bob = screen.getByRole('button', { name: '@ボブ' })
    const me = screen.getByRole('button', { name: '@アリス' })
    expect(bob).not.toHaveAttribute('data-me')
    expect(me).toHaveAttribute('data-me')
    // 参加していない人は、文字のまま
    expect(screen.getByTestId('post-body')).toHaveTextContent('重要 @ボブ と @アリス と @carol')

    await app.user.click(bob)
    expect(await screen.findByRole('dialog', { name: 'ボブ' })).toBeInTheDocument()
  })

  test('AC-F37-2 相手が表示名を変えると_メンションの表示も変わる', async () => {
    await open([post(1, '@bob_01', { mentions })])

    lastStomp().message('user.changed', { userId: 2, user: user('ロバート') })

    expect(screen.getByRole('button', { name: '@ロバート' })).toBeInTheDocument()
  })

  test('深すぎる入れ子の投稿は_書いたままの文字で出し_ほかの投稿は読める', async () => {
    const deep = '>'.repeat(3000) + 'a'
    await open([post(1, deep), post(2, 'ふつう')])

    expect(screen.getAllByTestId('post-body').map((e) => e.textContent)).toEqual([deep, 'ふつう'])
  })
})

describe('入力の候補', () => {
  test('AC-F37-1 @ を打つと参加者が出て_絞り込み_キーボードだけで選べる', async () => {
    const { api, user: person } = await open()
    await person.type(input(), 'ねえ@')
    await screen.findByRole('listbox', { name: 'メンションの候補' })
    expect(candidates()).toEqual(['ボブ@bob_01', 'キャロル@carol'])
    expect(active()).toBe('ボブ@bob_01')

    await person.keyboard('{ArrowDown}')
    expect(active()).toBe('キャロル@carol')
    await person.keyboard('{ArrowDown}')
    expect(active()).toBe('ボブ@bob_01')
    await person.keyboard('{ArrowUp}')
    expect(active()).toBe('キャロル@carol')

    await person.type(input(), 'ボ')
    expect(candidates()).toEqual(['ボブ@bob_01'])
    // 変換を決める Enter では選ばない
    fireEvent.keyDown(input(), { key: 'Enter', isComposing: true })
    expect(input()).toHaveValue('ねえ@ボ')
    await person.keyboard('{Enter}')

    expect(input()).toHaveValue('ねえ@bob_01 ')
    expect(input().selectionStart).toBe(10)
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
    // 選ぶ Enter では送らない
    expect(api.calls.filter((c) => c.method === 'POST')).toEqual([])
  })

  test('押しても選べ_文の途中にも入れられる', async () => {
    const { user: person } = await open()
    await person.type(input(), 'です')
    input().setSelectionRange(0, 0)
    await person.type(input(), '@ca', { initialSelectionStart: 0, initialSelectionEnd: 0 })

    await person.click(await screen.findByRole('option', { name: /キャロル/ }))

    expect(input()).toHaveValue('@carol です')
    expect(input().selectionStart).toBe(7)
    expect(input()).toHaveFocus()
  })

  test('Esc で閉じ_そのまま Enter で送れる。合う人がいなければ_何も出さない', async () => {
    const { api, user: person } = await open()
    await person.type(input(), '@')
    await screen.findByRole('listbox')
    await person.keyboard('{Escape}')
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
    await person.type(input(), 'zzz')
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()

    await person.keyboard('{Enter}')

    await waitFor(() =>
      expect(api.calls.find((c) => c.method === 'POST')?.body).toMatchObject({ body: '@zzz' }),
    )
  })

  test('編集でも候補が出て_Esc は候補だけを閉じる', async () => {
    const { user: person } = await open([post(1, 'はい')])
    await person.click(screen.getByRole('button', { name: '編集' }))
    const editor = screen.getByRole('textbox', { name: 'メッセージを編集' })
    await person.type(editor, ' @')
    await screen.findByRole('listbox')

    await person.keyboard('{Escape}')
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
    expect(editor).toBeInTheDocument()
    await person.type(editor, '{Backspace}@bo{Tab}')

    expect(editor).toHaveValue('はい @bob_01 ')
  })

  test('スレッドで Esc を押すと_候補だけを閉じ_スレッドは閉じない', async () => {
    const { api, user: person } = await open([post(1, 'はい')])
    api.on('GET /api/posts/10/replies', {
      status: 200,
      body: {
        root: post(1, 'はい'),
        posts: [],
        users: USERS,
        lastSeq: 1,
        hasBefore: false,
        hasAfter: false,
      },
    })
    await person.click(screen.getByRole('button', { name: '返信する' }))
    await person.type(screen.getByRole('textbox', { name: '返信を入力' }), '@')
    await screen.findByRole('listbox')

    await person.keyboard('{Escape}')

    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'スレッド' })).toBeInTheDocument()
  })

  test('AC-F37-1 DM では_相手だけが候補になる', async () => {
    const { user: person } = await open([], '/w/7/d/72')
    await person.type(input(), '@')

    await screen.findByRole('listbox')
    expect(candidates()).toEqual(['ボブ@bob_01'])
  })
})
