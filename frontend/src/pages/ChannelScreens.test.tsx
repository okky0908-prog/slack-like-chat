import { screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { clearCookies, fakeApi, problem } from '../test/fakeApi'
import { renderApp } from '../test/renderApp'

const ALICE = { id: 1, username: 'alice', displayName: 'アリス', statusText: '', avatarUrl: null }

const DEV = { id: 7, name: '開発', role: 'owner', generalChannelId: 70 }
const DEV_AS_MEMBER = { ...DEV, role: 'member' }

const GENERAL = {
  conversationId: 70,
  name: 'general',
  description: '',
  isPrivate: false,
  isGeneral: true,
  memberCount: 3,
  joined: true,
}
const DESIGN = {
  conversationId: 71,
  name: 'design',
  description: '見た目の相談',
  isPrivate: false,
  isGeneral: false,
  memberCount: 2,
  joined: true,
}
const SECRET = {
  conversationId: 72,
  name: 'secret',
  description: '',
  isPrivate: true,
  isGeneral: false,
  memberCount: 1,
  joined: true,
}
const RANDOM = {
  conversationId: 73,
  name: 'random-雑談',
  description: 'なんでも',
  isPrivate: false,
  isGeneral: false,
  memberCount: 5,
  joined: false,
}

/** サイドバーの1件（一覧の1件から作る） */
function sidebarItem(channel: typeof GENERAL) {
  return {
    conversationId: channel.conversationId,
    name: channel.name,
    isPrivate: channel.isPrivate,
    isGeneral: channel.isGeneral,
    isMuted: false,
    lastSeq: 0,
  }
}

beforeEach(() => {
  clearCookies()
  localStorage.clear()
  document.cookie = 'XSRF-TOKEN=t; path=/'
})

afterEach(() => {
  vi.unstubAllGlobals()
})

/** 参加しているチャンネルが、一覧の joined のものになる偽のサーバー */
function signedIn(
  workspace: unknown = DEV,
  channels: () => (typeof GENERAL)[] = () => [GENERAL, DESIGN, SECRET, RANDOM],
) {
  return fakeApi()
    .on('GET /api/me', { status: 200, body: ALICE })
    .on('GET /api/workspaces', { status: 200, body: [workspace] })
    .on('GET /api/workspaces/7/channels', () => ({ status: 200, body: channels() }))
    .on('GET /api/workspaces/7/sidebar', () => ({
      status: 200,
      body: {
        dms: [],
        users: {},
        channels: channels()
          .filter((c) => c.joined)
          .map(sidebarItem),
      },
    }))
}

function sidebar() {
  return within(screen.getByRole('navigation', { name: 'サイドバー' }))
}

async function sidebarChannels() {
  const list = await screen.findByRole('list', { name: 'チャンネル' })
  await waitFor(() => expect(within(list).getAllByRole('listitem').length).toBeGreaterThan(1))
  return within(list)
    .getAllByRole('link')
    .map((link) => link.textContent)
}

describe('サイドバーのチャンネル', () => {
  test('参加しているチャンネルを_generalを先頭にサーバーの並びで出し_今のものに印が付く', async () => {
    signedIn()
    renderApp('/w/7/c/71')

    expect(await sidebarChannels()).toEqual(['# general', '# design', '🔒 secret'])
    expect(sidebar().getByRole('link', { name: '# design' })).toHaveAttribute(
      'aria-current',
      'page',
    )
    expect(sidebar().getByRole('link', { name: '🔒 secret' })).toHaveAttribute('href', '/w/7/c/72')
    expect(sidebar().getByRole('link', { name: 'チャンネルを探す' })).toHaveAttribute(
      'href',
      '/w/7/channels',
    )
  })

  test('読めなければ_generalだけを出し_理由ともう一度読むボタンを出し_押すと読み直す', async () => {
    let fail = true
    signedIn().on('GET /api/workspaces/7/sidebar', () =>
      fail
        ? problem(503, 'UNAVAILABLE')
        : {
            status: 200,
            body: { channels: [GENERAL, DESIGN].map(sidebarItem), dms: [], users: {} },
          },
    )
    const { user } = renderApp('/w/7/c/70')

    const retry = await screen.findByRole('button', { name: 'チャンネルをもう一度読む' })
    expect(sidebar().getByText('チャンネルを読めませんでした')).toBeInTheDocument()
    expect(sidebar().getByRole('link', { name: '# general' })).toBeInTheDocument()

    fail = false
    await user.click(retry)

    expect(await sidebar().findByRole('link', { name: '# design' })).toBeInTheDocument()
  })

  test('AC-F20-4 オーナーにはチャンネルを作るボタンを出し_メンバーには出さない', async () => {
    signedIn()
    const view = renderApp('/w/7/c/70')
    await sidebarChannels()
    expect(sidebar().getByRole('button', { name: 'チャンネルを作る' })).toBeInTheDocument()
    view.unmount()

    signedIn(DEV_AS_MEMBER)
    renderApp('/w/7/c/70')
    await sidebarChannels()
    expect(sidebar().queryByRole('button', { name: 'チャンネルを作る' })).toBeNull()
  })
})

describe('S-20 ほかのチャンネルを開く', () => {
  test('参加しているチャンネルは_見出しと題名に名前を出し_見出しへフォーカスを移す', async () => {
    signedIn()
    renderApp('/w/7/c/72')

    const heading = await screen.findByRole('heading', { level: 1, name: '🔒 secret' })
    expect(heading).toHaveFocus()
    await waitFor(() => expect(document.title).toBe('🔒 secret | 開発 | Slack風チャット'))
  })

  test('AC-F22-2 参加していないパブリックは_名前と説明と参加者の数と参加するだけを出し_参加すると開く', async () => {
    let joined = false
    const api = signedIn(DEV, () => [GENERAL, { ...RANDOM, joined }]).on(
      'POST /api/channels/73/join',
      () => {
        joined = true
        return { status: 204 }
      },
    )
    const { user } = renderApp('/w/7/c/73')

    expect(
      await screen.findByRole('heading', { level: 1, name: '# random-雑談' }),
    ).toBeInTheDocument()
    expect(screen.getByText('なんでも')).toBeInTheDocument()
    expect(screen.getByText('参加者 5人')).toBeInTheDocument()
    expect(screen.getByText('参加すると、過去の投稿も読めます')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '参加する' }))

    expect(await sidebar().findByRole('link', { name: '# random-雑談' })).toHaveAttribute(
      'aria-current',
      'page',
    )
    expect(screen.queryByRole('button', { name: '参加する' })).toBeNull()
    expect(api.calls.some((c) => c.method === 'POST' && c.path === '/api/channels/73/join')).toBe(
      true,
    )
  })

  test('参加しようとしてチャンネルがもうなければ_理由を出す', async () => {
    signedIn(DEV, () => [GENERAL, RANDOM]).on(
      'POST /api/channels/73/join',
      problem(404, 'NOT_FOUND'),
    )
    const { user } = renderApp('/w/7/c/73')

    await user.click(await screen.findByRole('button', { name: '参加する' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('このチャンネルはもうありません')
  })

  test('一覧にない（見えない・ない）チャンネルは_S-90', async () => {
    signedIn()
    renderApp('/w/7/c/99')

    expect(
      await screen.findByRole('heading', { level: 1, name: '見つかりません' }),
    ).toBeInTheDocument()
  })
})

describe('S-22 チャンネルを探す', () => {
  async function openChannels(workspace: unknown = DEV) {
    const api = signedIn(workspace)
    const view = renderApp('/w/7/channels')
    await screen.findByRole('heading', { level: 1, name: 'チャンネルを探す' })
    await screen.findByRole('list', { name: 'チャンネル一覧' })
    return { api, ...view }
  }

  function rows() {
    return within(screen.getByRole('list', { name: 'チャンネル一覧' })).getAllByRole('listitem')
  }

  test('AC-F22-1 名前・説明・参加者の数と_参加しているかが分かり_参加中は押すと開く', async () => {
    const { user } = await openChannels()

    await waitFor(() => expect(document.title).toBe('チャンネルを探す | 開発 | Slack風チャット'))
    expect(screen.getByRole('heading', { level: 1, name: 'チャンネルを探す' })).toHaveFocus()
    expect(rows()).toHaveLength(4)
    const design = rows()[1]
    expect(design).toHaveTextContent('# design')
    expect(design).toHaveTextContent('見た目の相談')
    expect(design).toHaveTextContent('2人')
    expect(within(rows()[2]).getByText('🔒 secret')).toBeInTheDocument()
    expect(within(rows()[3]).getByRole('button', { name: 'random-雑談 に参加する' })).toBeVisible()

    await user.click(within(design).getByRole('link', { name: '# design（参加中）' }))

    expect(screen.getByTestId('location')).toHaveTextContent('/w/7/c/71')
  })

  test('AC-F22-1 名前の一部で_大文字と小文字_全角と半角を区別せずに絞り込み_合わなければ見つかりません', async () => {
    const { user } = await openChannels()

    await user.type(screen.getByLabelText('絞り込み'), ' ＲＡＮ ')
    expect(rows()).toHaveLength(1)
    expect(screen.getByText('4件中 1件')).toBeInTheDocument()

    await user.clear(screen.getByLabelText('絞り込み'))
    await user.type(screen.getByLabelText('絞り込み'), 'ない名前')
    expect(screen.getByText('見つかりません')).toBeInTheDocument()
  })

  test('AC-F22-2 参加するを押すと参加し_そのチャンネルを開く', async () => {
    const { api, user } = await openChannels()
    api.on('POST /api/channels/73/join', { status: 204 })

    await user.click(screen.getByRole('button', { name: 'random-雑談 に参加する' }))

    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/w/7/c/73'))
  })

  test('AC-F20-4 オーナーにはチャンネルを作るを出し_メンバーには出さない', async () => {
    const view = await openChannels()
    expect(
      within(screen.getByRole('main')).getByRole('button', { name: 'チャンネルを作る' }),
    ).toBeInTheDocument()
    view.unmount()

    await openChannels(DEV_AS_MEMBER)
    expect(
      within(screen.getByRole('main')).queryByRole('button', { name: 'チャンネルを作る' }),
    ).toBeNull()
  })

  test('参加していないワークスペースは_S-90', async () => {
    signedIn()
    renderApp('/w/9/channels')

    expect(
      await screen.findByRole('heading', { level: 1, name: '見つかりません' }),
    ).toBeInTheDocument()
  })
})

describe('D-02 チャンネルを作る', () => {
  async function openDialog(channels: () => (typeof GENERAL)[] = () => [GENERAL]) {
    const api = signedIn(DEV, channels)
    const view = renderApp('/w/7/c/70')
    await screen.findByRole('navigation', { name: 'サイドバー' })
    await view.user.click(await sidebar().findByRole('button', { name: 'チャンネルを作る' }))
    const dialog = within(screen.getByRole('dialog', { name: 'チャンネルを作る' }))
    return { api, dialog, ...view }
  }

  test('AC-F20-1 公開の範囲の違いを示し_初めはパブリックで_作るとそのチャンネルを開きサイドバーに出る', async () => {
    let created = false
    const NEW = {
      ...DESIGN,
      conversationId: 75,
      name: 'new',
      description: '新しい',
      memberCount: 1,
    }
    const { api, dialog, user } = await openDialog(() => (created ? [GENERAL, NEW] : [GENERAL]))
    api.on('POST /api/workspaces/7/channels', () => {
      created = true
      return { status: 201, body: NEW }
    })

    expect(dialog.getByRole('radio', { name: /パブリック/ })).toBeChecked()
    expect(
      dialog.getByText('ワークスペースの全員が見つけて参加でき、過去の投稿も読めます'),
    ).toBeInTheDocument()
    expect(dialog.getByText('招待された人だけが、あることを知り、読めます')).toBeInTheDocument()
    await user.type(dialog.getByLabelText('名前'), 'New')
    await user.type(dialog.getByLabelText('説明'), '新しい')
    await user.click(dialog.getByRole('button', { name: '作る' }))

    expect(await screen.findByRole('heading', { level: 1, name: '# new' })).toBeInTheDocument()
    expect(screen.getByTestId('location')).toHaveTextContent('/w/7/c/75')
    expect(api.calls.find((c) => c.method === 'POST')?.body).toEqual({
      name: 'New',
      description: '新しい',
      isPrivate: false,
    })
    expect(await sidebar().findByRole('link', { name: '# new' })).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  test('AC-F20-1 チャンネルを探すを開いたあと_#generalから作っても_移った時点でもう開いている', async () => {
    // S-22 で読んだ一覧は、#general の画面では使われない。作ったあと、それも読み直してから移る
    let created = false
    const NEW = { ...DESIGN, conversationId: 75, name: 'new', memberCount: 1 }
    const api = signedIn(DEV, () => (created ? [GENERAL, NEW] : [GENERAL]))
    api.on('POST /api/workspaces/7/channels', () => {
      created = true
      return { status: 201, body: NEW }
    })
    const { user } = renderApp('/w/7/channels')
    await screen.findByRole('list', { name: 'チャンネル一覧' })
    await user.click(sidebar().getByRole('link', { name: '# general' }))
    await screen.findByRole('heading', { level: 1, name: '# general' })
    await user.click(sidebar().getByRole('button', { name: 'チャンネルを作る' }))
    const dialog = within(screen.getByRole('dialog', { name: 'チャンネルを作る' }))
    await user.type(dialog.getByLabelText('名前'), 'new')
    await user.click(dialog.getByRole('button', { name: '作る' }))

    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/w/7/c/75'))
    expect(screen.getByRole('heading', { level: 1, name: '# new' })).toBeInTheDocument()
  })

  test('AC-F20-1 プライベートを選んで作れる', async () => {
    const { api, dialog, user } = await openDialog()
    api.on('POST /api/workspaces/7/channels', { status: 201, body: SECRET })

    await user.type(dialog.getByLabelText('名前'), 'secret')
    await user.click(dialog.getByRole('radio', { name: /プライベート/ }))
    await user.click(dialog.getByRole('button', { name: '作る' }))

    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/w/7/c/72'))
    expect(api.calls.find((c) => c.method === 'POST')?.body).toMatchObject({ isPrivate: true })
  })

  test.each([
    ['name', 'REQUIRED', '名前', '名前を入れてください'],
    ['name', 'TOO_LONG', '名前', '名前は50文字以内にしてください'],
    ['name', 'INVALID_FORMAT', '名前', '名前に空白・#・@ や、見えない文字は使えません'],
    ['description', 'TOO_LONG', '説明', '説明は250文字以内にしてください'],
    ['description', 'INVALID_FORMAT', '説明', '説明に改行や、文字の向きを変える記号は使えません'],
  ])(
    'AC-F20-2 %s が決まりの外（%s）なら_欄の下に理由を出し_入力を残す',
    async (field, code, label, message) => {
      const { api, dialog, user } = await openDialog()
      api.on(
        'POST /api/workspaces/7/channels',
        problem(400, 'VALIDATION_ERROR', { errors: [{ field, code }] }),
      )

      await user.type(dialog.getByLabelText(label), 'a b')
      await user.click(dialog.getByRole('button', { name: '作る' }))

      const input = dialog.getByLabelText(label)
      await waitFor(() =>
        expect(input).toHaveAccessibleDescription(expect.stringContaining(message)),
      )
      expect(input).toHaveValue('a b')
    },
  )

  test('AC-F20-3 使われている名前なら_名前の欄の下に理由を出す', async () => {
    const { api, dialog, user } = await openDialog()
    api.on('POST /api/workspaces/7/channels', problem(409, 'CHANNEL_NAME_TAKEN'))

    await user.type(dialog.getByLabelText('名前'), 'general')
    await user.click(dialog.getByRole('button', { name: '作る' }))

    await waitFor(() =>
      expect(dialog.getByLabelText('名前')).toHaveAccessibleDescription(
        expect.stringContaining('その名前のチャンネルはもうあります'),
      ),
    )
  })

  test('オーナーでなくなっていたら_ダイアログの中に理由を出す', async () => {
    const { api, dialog, user } = await openDialog()
    api.on('POST /api/workspaces/7/channels', problem(403, 'FORBIDDEN'))

    await user.type(dialog.getByLabelText('名前'), 'dev')
    await user.click(dialog.getByRole('button', { name: '作る' }))

    expect(await dialog.findByRole('alert')).toHaveTextContent(
      'オーナーではなくなったため、できませんでした',
    )
  })

  test('やめると閉じ_フォーカスが開いたボタンに戻る', async () => {
    const { dialog, user } = await openDialog()

    await user.click(dialog.getByRole('button', { name: 'やめる' }))

    expect(screen.queryByRole('dialog')).toBeNull()
    expect(sidebar().getByRole('button', { name: 'チャンネルを作る' })).toHaveFocus()
  })
})

describe('/w/:id で最後に開いていたチャンネルを開く', () => {
  /** チャンネルを開いて見出しが出るまで待ち、画面を閉じる（このブラウザで開いたことにする） */
  async function visit(path: string, heading: string) {
    const view = renderApp(path)
    await screen.findByRole('heading', { level: 1, name: heading })
    view.unmount()
  }

  test('AC-F13-1 最後に開いていたチャンネルを開く', async () => {
    signedIn()
    await visit('/w/7/c/72', '🔒 secret')

    renderApp('/w/7')

    expect(await screen.findByRole('heading', { level: 1, name: '🔒 secret' })).toBeInTheDocument()
    expect(screen.getByTestId('location')).toHaveTextContent('/w/7/c/72')
  })

  test('AC-F13-1 ワークスペースの切替から戻っても_最後に開いていたチャンネルを開く', async () => {
    signedIn()
    await visit('/w/7/c/71', '# design')
    await visit('/w/7/c/70', '# general')
    await visit('/w/7/c/72', '🔒 secret')

    const { user } = renderApp('/w/7/members')
    await user.click(await screen.findByRole('button', { name: /ワークスペースの切替/ }))
    await user.click(
      within(screen.getByRole('list', { name: 'ワークスペース' })).getByRole('link', {
        name: '開発',
      }),
    )

    expect(await screen.findByRole('heading', { level: 1, name: '🔒 secret' })).toBeInTheDocument()
  })

  test('AC-F13-1 最後に開いていたチャンネルから抜けていれば_generalを開く', async () => {
    let joined = true
    signedIn(DEV, () => [GENERAL, { ...DESIGN, joined }])
    await visit('/w/7/c/71', '# design')
    joined = false

    renderApp('/w/7')

    expect(await screen.findByRole('heading', { level: 1, name: '# general' })).toBeInTheDocument()
    expect(screen.getByTestId('location')).toHaveTextContent('/w/7/c/70')
  })

  test('AC-F13-1 サイドバーを読めなければ_generalを開く', async () => {
    const api = signedIn()
    await visit('/w/7/c/71', '# design')
    api.on('GET /api/workspaces/7/sidebar', problem(503, 'UNAVAILABLE'))

    renderApp('/w/7')

    expect(await screen.findByRole('heading', { level: 1, name: '# general' })).toBeInTheDocument()
    expect(screen.getByTestId('location')).toHaveTextContent('/w/7/c/70')
  })

  test('AC-F13-1 参加していないパブリックを見ただけなら_覚えない', async () => {
    signedIn()
    await visit('/w/7/c/71', '# design')
    await visit('/w/7/c/73', '# random-雑談')

    renderApp('/w/7')

    expect(await screen.findByRole('heading', { level: 1, name: '# design' })).toBeInTheDocument()
  })
})

describe('640px 未満のサイドバーが_開いたまま残らない', () => {
  function openButton() {
    return screen.getByRole('button', { name: 'サイドバーを開く' })
  }

  test('サイドバーを開いたままD-02で作ると_閉じて作ったチャンネルを出す', async () => {
    let created = false
    const NEW = { ...DESIGN, conversationId: 75, name: 'new', memberCount: 1 }
    const api = signedIn(DEV, () => (created ? [GENERAL, DESIGN, NEW] : [GENERAL, DESIGN]))
    api.on('POST /api/workspaces/7/channels', () => {
      created = true
      return { status: 201, body: NEW }
    })
    // #general でない画面から作る（#general の画面とは組み立てが違うため）
    const { user } = renderApp('/w/7/c/71')
    await screen.findByRole('heading', { level: 1, name: '# design' })
    await user.click(openButton())
    await user.click(sidebar().getByRole('button', { name: 'チャンネルを作る' }))
    const dialog = within(screen.getByRole('dialog', { name: 'チャンネルを作る' }))
    await user.type(dialog.getByLabelText('名前'), 'new')
    await user.click(dialog.getByRole('button', { name: '作る' }))

    await waitFor(() =>
      expect(screen.getByRole('heading', { level: 1, name: '# new' })).toHaveFocus(),
    )
    expect(openButton()).toHaveAttribute('aria-expanded', 'false')
  })

  test('サイドバーを開いたままブラウザの戻るでチャンネルが変わると_閉じる', async () => {
    signedIn()
    const { user, navigate } = renderApp('/w/7/c/71')
    await screen.findByRole('heading', { level: 1, name: '# design' })
    await user.click(sidebar().getByRole('link', { name: '🔒 secret' }))
    await screen.findByRole('heading', { level: 1, name: '🔒 secret' })
    await user.click(openButton())

    await navigate(-1)

    await waitFor(() =>
      expect(screen.getByRole('heading', { level: 1, name: '# design' })).toHaveFocus(),
    )
    expect(openButton()).toHaveAttribute('aria-expanded', 'false')
  })

  test('開いたままブラウザの戻るで閉じたあと_進むで元の画面へ戻っても_開き直さない', async () => {
    signedIn()
    const { user, navigate } = renderApp('/w/7/c/71')
    await screen.findByRole('heading', { level: 1, name: '# design' })
    await user.click(sidebar().getByRole('link', { name: '🔒 secret' }))
    await screen.findByRole('heading', { level: 1, name: '🔒 secret' })
    await user.click(openButton())

    await navigate(-1)
    await screen.findByRole('heading', { level: 1, name: '# design' })
    await navigate(1)

    await waitFor(() =>
      expect(screen.getByRole('heading', { level: 1, name: '🔒 secret' })).toHaveFocus(),
    )
    expect(openButton()).toHaveAttribute('aria-expanded', 'false')
  })
})
