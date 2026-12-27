import { act, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { clearCookies, fakeApi, problem } from '../test/fakeApi'
import { lastStomp } from '../test/fakeStomp'
import { renderApp } from '../test/renderApp'

// 人・ワークスペース・チャンネルの変化の知らせ（docs/api.md 4.3、docs/screens.md 3.5）

const ALICE = { id: 1, username: 'alice', displayName: 'アリス', statusText: '', avatarUrl: null }
const BOB = { displayName: 'ボブ', avatarUrl: null, deleted: false }
const channel = (conversationId: number, name: string, overrides = {}) => ({
  conversationId,
  name,
  description: '',
  isPrivate: false,
  isGeneral: name === 'general',
  isMuted: false,
  lastSeq: 0,
  memberCount: 2,
  joined: true,
  ...overrides,
})
const GENERAL = channel(70, 'general')
const DESIGN = channel(71, 'design')
const DEV = { id: 7, name: '開発', role: 'member', generalChannelId: 70 }
const SALES = { id: 8, name: '営業', role: 'member', generalChannelId: 80 }
const member = (id: number, displayName: string, role = 'member') => ({
  id,
  username: `user${id}`,
  displayName,
  statusText: '',
  avatarUrl: null,
  role,
})

type Channels = ReturnType<typeof channel>[]

/** 参加しているチャンネルの一覧とサイドバーを、同じ中身にする */
function setChannels(api: ReturnType<typeof fakeApi>, channels: Channels) {
  api
    .on('GET /api/workspaces/7/channels', { status: 200, body: channels })
    .on('GET /api/workspaces/7/sidebar', {
      status: 200,
      body: {
        channels: channels.filter((c) => c.joined),
        dms: [{ conversationId: 72, partnerId: 2, lastPostAt: '2026-12-27T00:00:00Z' }],
        users: { '2': BOB },
      },
    })
}

function server() {
  const api = fakeApi()
    .on('GET /api/me', { status: 200, body: ALICE })
    .on('GET /api/workspaces', { status: 200, body: [DEV, SALES] })
    .on('GET /api/workspaces/7/members', {
      status: 200,
      body: [member(2, 'ボブ', 'owner'), member(1, 'アリス')],
    })
    .on('GET /api/workspaces/8/channels', { status: 200, body: [channel(80, 'general')] })
    .on('GET /api/workspaces/8/sidebar', {
      status: 200,
      body: { channels: [channel(80, 'general')], dms: [], users: {} },
    })
    .on('GET /api/dms/72', {
      status: 200,
      body: {
        conversationId: 72,
        workspaceId: 7,
        partnerId: 2,
        partnerLeft: false,
        users: { '2': BOB },
      },
    })
  setChannels(api, [GENERAL, DESIGN])
  return api
}

async function open(path: string, heading: string | RegExp, options = {}) {
  const api = server()
  const app = renderApp(path, options)
  await screen.findByRole('heading', { level: 1, name: heading })
  await within(screen.getByRole('navigation', { name: 'サイドバー' })).findByText('# design')
  lastStomp().connected()
  return { api, ...app }
}

const arrives = (type: string, data: unknown) => lastStomp().message(type, data)
const location = () => screen.getByTestId('location').textContent
const sidebar = () => within(screen.getByRole('navigation', { name: 'サイドバー' }))

beforeEach(() => {
  clearCookies()
  localStorage.clear()
  document.cookie = 'XSRF-TOKEN=t; path=/'
})
afterEach(() => vi.unstubAllGlobals())

describe('見られなくなったとき', () => {
  const removedWorkspace = (reason: string, byUserId = 2) => ({
    workspaceId: 7,
    name: '開発',
    reason,
    byUserId,
  })
  const removedChannel = (reason: string, byUserId = 2) => ({
    workspaceId: 7,
    conversationId: 71,
    name: 'design',
    reason,
    byUserId,
  })

  test.each([
    ['kicked', '開発から退出させられました'],
    ['deleted', '開発は削除されました'],
  ])(
    'AC-F15-2 AC-F16-2 ワークスペースを見られなくなると（%s）_ほかのワークスペースへ移り_理由が出る',
    async (reason, message) => {
      const { api, user } = await open('/w/7/c/71', '# design')
      api.on('GET /api/workspaces', { status: 200, body: [SALES] })
      api.on('GET /api/workspaces/7/sidebar', problem(404, 'NOT_FOUND'))

      arrives('workspace.removed', removedWorkspace(reason))

      await waitFor(() => expect(location()).toBe('/w/8/c/80'))
      expect(screen.getByRole('status')).toHaveTextContent(message)
      await user.click(screen.getByRole('button', { name: '閉じる' }))
      expect(screen.queryByRole('status')).not.toBeInTheDocument()
    },
  )

  test('AC-F15-2 一覧の取り直しが終わらなくても_ほかのワークスペースへ移る', async () => {
    const { api } = await open('/w/7/c/71', '# design')
    api.on('GET /api/workspaces', () => new Promise(() => {}))

    arrives('workspace.removed', removedWorkspace('kicked'))

    await waitFor(() => expect(location()).toBe('/w/8/c/80'))
  })

  // 退出すると、操作の応答と知らせの両方がトップへ移る。2回目が、次のワークスペースへ移る途中に重なることがある
  test.each(['/', '/w/8'])(
    'AC-F16-4 %s が描かれた直後に_もう一度そこへ移っても_白い画面で止まらず_次のワークスペースが開く',
    async (path) => {
      const { api } = await open('/w/7/c/71', '# design', { repeat: path })
      api.on('GET /api/workspaces', { status: 200, body: [SALES] })

      arrives('workspace.removed', removedWorkspace('left', 1))

      await waitFor(() => expect(location()).toBe('/w/8/c/80'))
    },
  )

  test('番号の始まりが同じだけの_別のチャンネルの知らせでは移らない', async () => {
    const { api } = await open('/w/7/c/71', '# design')
    setChannels(api, [GENERAL, channel(71, 'ui')])

    arrives('conversation.removed', { ...removedChannel('removed'), conversationId: 7 })

    await sidebar().findByText('# ui')
    expect(location()).toBe('/w/7/c/71')
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  test('AC-F15-3 開いていないワークスペースからキックされても_画面はそのまま', async () => {
    const { api } = await open('/w/7/c/71', '# design')
    api.on('GET /api/workspaces', { status: 200, body: [DEV] })

    arrives('workspace.removed', { ...removedWorkspace('kicked'), workspaceId: 8, name: '営業' })

    await waitFor(() =>
      expect(screen.queryByRole('link', { name: '営業' })).not.toBeInTheDocument(),
    )
    expect(location()).toBe('/w/7/c/71')
    expect(screen.queryByText(/退出させられました/)).not.toBeInTheDocument()
  })

  test.each([
    ['removed', 'designから外されました'],
    ['deleted', 'designは削除されました'],
  ])(
    'AC-F21-1 AC-F27-3 開いているチャンネルを見られなくなると（%s）_#general へ移り_理由が出る',
    async (reason, message) => {
      const { api } = await open('/w/7/c/71', '# design')
      setChannels(api, [GENERAL])

      arrives('conversation.removed', removedChannel(reason))

      await screen.findByRole('heading', { level: 1, name: '# general' })
      expect(location()).toBe('/w/7/c/70')
      expect(screen.getByRole('status')).toHaveTextContent(message)
      await waitFor(() => expect(sidebar().queryByText('# design')).not.toBeInTheDocument())
    },
  )

  test('開いていないチャンネルなら_サイドバーから消えるだけ', async () => {
    const { api } = await open('/w/7/c/70', '# general')
    setChannels(api, [GENERAL])

    arrives('conversation.removed', removedChannel('removed'))

    await waitFor(() => expect(sidebar().queryByText('# design')).not.toBeInTheDocument())
    expect(screen.queryByText(/外されました/)).not.toBeInTheDocument()
  })

  test.each(['left', 'deleted'])(
    '自分の操作なら（%s）_ほかのタブも移るが_理由は出さない',
    async (reason) => {
      await open('/w/7/c/71', '# design')

      arrives('conversation.removed', removedChannel(reason, 1))

      await screen.findByRole('heading', { level: 1, name: '# general' })
      expect(screen.queryByText(/外されました|削除されました/)).not.toBeInTheDocument()
    },
  )
})

describe('一覧と表示の更新', () => {
  test('AC-F23-1 招待されると_サイドバーに出て_押すとそのまま開ける', async () => {
    const { api, user } = await open('/w/7/members', 'メンバー')
    setChannels(api, [GENERAL, DESIGN, channel(75, 'secret', { isPrivate: true })])

    arrives('conversation.added', { workspaceId: 7, conversationId: 75 })

    await user.click(await sidebar().findByText('🔒 secret'))
    expect(await screen.findByRole('heading', { level: 1, name: '🔒 secret' })).toBeInTheDocument()
  })

  test('AC-F23-1 招待されると_今の画面で使っていないチャンネルの一覧も取り直す', async () => {
    const { api, user } = await open('/w/7/c/71', '# design')
    await user.click(sidebar().getByRole('link', { name: 'メンバー' }))
    await screen.findByRole('heading', { level: 1, name: 'メンバー' })
    const reads = () => api.calls.filter((c) => c.path === '/api/workspaces/7/channels').length
    const before = reads()

    arrives('conversation.added', { workspaceId: 7, conversationId: 75 })

    await waitFor(() => expect(reads()).toBe(before + 1))
  })

  test('AC-F20-1 AC-F24-2 チャンネルを探す画面の一覧が変わる', async () => {
    const { api } = await open('/w/7/channels', 'チャンネルを探す')
    const list = await screen.findByRole('list', { name: 'チャンネル一覧' })
    setChannels(api, [GENERAL, channel(76, 'new', { joined: false })])

    arrives('workspace.channelsChanged', { workspaceId: 7 })

    expect(await within(list).findByText('# new')).toBeInTheDocument()
    expect(within(list).queryByText('# design')).not.toBeInTheDocument()
  })

  test('AC-F25-1 開いているチャンネルの名前と参加者の数が変わる', async () => {
    const { api } = await open('/w/7/c/71', '# design')
    setChannels(api, [GENERAL, channel(71, 'ui', { memberCount: 5 })])

    arrives('conversation.changed', { workspaceId: 7, conversationId: 71 })

    expect(await screen.findByRole('heading', { level: 1, name: '# ui' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '参加者 5人' })).toBeInTheDocument()
    expect(await sidebar().findByText('# ui')).toBeInTheDocument()
  })

  test('AC-F16-1 AC-F16-3 ワークスペースの名前と役割が変わる', async () => {
    const { api } = await open('/w/7/members', 'メンバー')
    expect(screen.queryByRole('button', { name: /をキック/ })).not.toBeInTheDocument()
    api.on('GET /api/workspaces', {
      status: 200,
      body: [{ ...DEV, name: '開発部', role: 'owner' }, SALES],
    })
    api.on('GET /api/workspaces/7/members', {
      status: 200,
      body: [member(1, 'アリス', 'owner'), member(2, 'ボブ')],
    })

    arrives('workspace.changed', { workspaceId: 7 })

    expect(await screen.findByRole('button', { name: /^開発部/ })).toBeInTheDocument()
    expect(await screen.findByRole('button', { name: 'ボブ をキック' })).toBeInTheDocument()
  })

  test('AC-F12-1 メンバー一覧に_参加した人が出る', async () => {
    const { api } = await open('/w/7/members', 'メンバー')
    const list = await screen.findByRole('list', { name: 'メンバー一覧' })
    api.on('GET /api/workspaces/7/members', {
      status: 200,
      body: [member(2, 'ボブ', 'owner'), member(1, 'アリス'), member(3, 'キャロル')],
    })

    arrives('workspace.membersChanged', { workspaceId: 7 })

    expect(await within(list).findByText('キャロル')).toBeInTheDocument()
  })

  test('AC-F31-4 開いている DM の相手がいなくなると_送れない理由に変わる', async () => {
    const { api } = await open('/w/7/d/72', 'ボブ')
    api.on('GET /api/dms/72', {
      status: 200,
      body: {
        conversationId: 72,
        workspaceId: 7,
        partnerId: 2,
        partnerLeft: true,
        users: { '2': BOB },
      },
    })

    arrives('workspace.membersChanged', { workspaceId: 7 })

    expect(await screen.findByText(/相手がこのワークスペースにいないため/)).toBeInTheDocument()
  })

  test('AC-F03-1 表示名が変わると_過去の投稿とサイドバーの表示も変わる', async () => {
    const api = server().on('GET /api/conversations/70/posts', {
      status: 200,
      body: {
        posts: [
          {
            id: 10,
            conversationId: 70,
            parentId: null,
            authorId: 2,
            seq: 1,
            changeSeq: 1,
            body: 'こんにちは',
            mentions: [],
            attachments: [],
            reactions: [],
            replyCount: 0,
            lastReplyAt: null,
            createdAt: '2026-12-27T00:00:00Z',
            editedAt: null,
            deletedAt: null,
          },
        ],
        users: { '2': BOB },
        lastSeq: 1,
        hasBefore: false,
        hasAfter: false,
      },
    })
    renderApp('/w/7/c/70')
    const log = await screen.findByRole('log', { name: '投稿' })
    expect(within(log).getByRole('button', { name: 'ボブ' })).toBeInTheDocument()
    expect(await sidebar().findByText('ボブ')).toBeInTheDocument()
    lastStomp().connected()
    const renamed = { ...BOB, displayName: 'ボブ2世' }
    api.on('GET /api/workspaces/7/sidebar', {
      status: 200,
      body: {
        channels: [GENERAL],
        dms: [{ conversationId: 72, partnerId: 2, lastPostAt: '2026-12-27T00:00:00Z' }],
        users: { '2': renamed },
      },
    })

    arrives('user.changed', { userId: 2, user: renamed })

    expect(within(log).getByRole('button', { name: 'ボブ2世' })).toBeInTheDocument()
    expect(within(log).queryByRole('button', { name: 'ボブ' })).not.toBeInTheDocument()
    expect(await sidebar().findByText('ボブ2世')).toBeInTheDocument()
  })

  test('AC-F03-1 自分の表示名を変えると_ほかのタブの自分のメニューも変わる', async () => {
    const { api } = await open('/w/7/c/70', '# general')
    api.on('GET /api/me', { status: 200, body: { ...ALICE, displayName: 'アリス2世' } })

    arrives('user.changed', { userId: 1, user: { ...BOB, displayName: 'アリス2世' } })

    expect(
      await screen.findByRole('button', {
        name: /アリス2世.*自分のメニュー|自分のメニュー.*アリス2世/,
      }),
    ).toBeInTheDocument()
  })
})

test('AC-F40-1 つながったら_切れている間の変化を_ワークスペース・メンバー・チャンネル・DM でも補う', async () => {
  const { api } = await open('/w/7/members', 'メンバー')
  const reads = (path: string) => api.calls.filter((c) => c.path === path).length
  const paths = ['/api/workspaces', '/api/workspaces/7/members', '/api/workspaces/7/sidebar']
  const before = paths.map(reads)

  lastStomp().message('ready')
  await act(async () => {})

  await waitFor(() => expect(paths.map(reads)).toEqual(before.map((n) => n + 1)))
})
