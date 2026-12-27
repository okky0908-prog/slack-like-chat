import { screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { clearCookies, fakeApi, problem, type FakeResponse } from '../test/fakeApi'
import { renderApp } from '../test/renderApp'

const ALICE = { id: 1, username: 'alice', displayName: 'アリス', statusText: '', avatarUrl: null }
const BOB = { id: 2, username: 'bob', displayName: 'ボブ', statusText: '', avatarUrl: null }

const DEV = { id: 7, name: '開発', role: 'owner', generalChannelId: 70 }
const SALES = { id: 8, name: '営業', role: 'member', generalChannelId: 80 }

beforeEach(() => {
  clearCookies()
  localStorage.clear()
  document.cookie = 'XSRF-TOKEN=t; path=/'
})

afterEach(() => {
  vi.unstubAllGlobals()
})

/** ログインしている人と、その人が参加しているワークスペースを決めた偽のサーバー */
function signedIn(workspaces: unknown[] | (() => FakeResponse), me: unknown = ALICE) {
  return fakeApi()
    .on('GET /api/me', { status: 200, body: me })
    .on(
      'GET /api/workspaces',
      typeof workspaces === 'function' ? workspaces : { status: 200, body: workspaces },
    )
}

async function findChannelHeading(name = '# general') {
  return screen.findByRole('heading', { level: 1, name })
}

function switcherButton() {
  return screen.getByRole('button', { name: /ワークスペースの切替/ })
}

async function openSwitcher(user: ReturnType<typeof renderApp>['user']) {
  await user.click(switcherButton())
  return within(screen.getByRole('list', { name: 'ワークスペース' }))
}

describe('S-10 ワークスペースなしの案内', () => {
  test('AC-F13-3 参加しているワークスペースがなければ_作成と招待の案内と自分のメニューを出す', async () => {
    signedIn([])
    const { user } = renderApp('/')

    expect(
      await screen.findByRole('heading', { level: 1, name: 'ワークスペースがありません' }),
    ).toBeInTheDocument()
    await waitFor(() => expect(document.title).toBe('ワークスペースがありません | Slack風チャット'))
    expect(screen.getByText('招待リンクをもらったら、開くと参加できます')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'ワークスペースを作る' })).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /自分のメニュー/ }))
    const menu = within(screen.getByRole('list', { name: '自分のメニュー' }))
    expect(menu.getByRole('link', { name: 'プロフィールの設定' })).toHaveAttribute(
      'href',
      '/settings/profile',
    )
    expect(menu.getByRole('link', { name: 'アカウントの設定' })).toHaveAttribute(
      'href',
      '/settings/account',
    )
    expect(menu.getByRole('button', { name: 'ログアウト' })).toBeInTheDocument()
  })

  test('一覧を読めなければ_理由ともう一度試すを出し_試すと読み直す', async () => {
    let fail = true
    signedIn(() => (fail ? problem(503, 'UNAVAILABLE') : { status: 200, body: [] }))
    const { user } = renderApp('/')

    expect(await screen.findByRole('alert')).toHaveTextContent('しばらくしてからやり直してください')
    fail = false
    await user.click(screen.getByRole('button', { name: 'もう一度試す' }))

    expect(
      await screen.findByRole('heading', { level: 1, name: 'ワークスペースがありません' }),
    ).toBeInTheDocument()
  })
})

describe('D-01 ワークスペースを作る', () => {
  async function openDialog() {
    const api = signedIn([])
    const view = renderApp('/')
    await view.user.click(await screen.findByRole('button', { name: 'ワークスペースを作る' }))
    const dialog = within(screen.getByRole('dialog', { name: 'ワークスペースを作る' }))
    return { api, dialog, ...view }
  }

  test('AC-F10-1 作ると_そのワークスペースのgeneralが開き_切替に名前が出る', async () => {
    const { api, dialog, user } = await openDialog()
    api.on('POST /api/workspaces', () => {
      // 作ったあとの読み直しには、本物のサーバーと同じく、作ったものが入る
      api.on('GET /api/workspaces', { status: 200, body: [DEV] })
      return { status: 201, body: DEV }
    })

    await user.type(dialog.getByLabelText('名前'), '開発')
    await user.click(dialog.getByRole('button', { name: '作る' }))

    expect(await findChannelHeading()).toBeInTheDocument()
    expect(screen.getByTestId('location')).toHaveTextContent('/w/7/c/70')
    expect(api.calls.find((c) => c.method === 'POST')?.body).toEqual({ name: '開発' })
    expect(switcherButton()).toHaveTextContent('開発')
    expect(screen.queryByRole('dialog')).toBeNull()
    await waitFor(() => expect(document.title).toBe('# general | 開発 | Slack風チャット'))
  })

  test.each([
    ['REQUIRED', '名前を入れてください'],
    ['TOO_LONG', '名前は50文字以内にしてください'],
    ['INVALID_FORMAT', '名前に改行や、文字の向きを変える記号は使えません'],
  ])('AC-F10-2 名前が決まりの外（%s）なら_欄の下に理由を出し_入力を残す', async (code, message) => {
    const { api, dialog, user } = await openDialog()
    api.on(
      'POST /api/workspaces',
      problem(400, 'VALIDATION_ERROR', { errors: [{ field: 'name', code }] }),
    )

    await user.type(dialog.getByLabelText('名前'), '  ')
    await user.click(dialog.getByRole('button', { name: '作る' }))

    const input = dialog.getByLabelText('名前')
    await waitFor(() => expect(input).toHaveAccessibleDescription(expect.stringContaining(message)))
    expect(input).toHaveAttribute('aria-invalid', 'true')
    expect(input).toHaveValue('  ')
    expect(screen.getByTestId('location')).toHaveTextContent(/^\/$/)
  })

  test('通信に失敗したら_ダイアログの中に理由を出す', async () => {
    const { api, dialog, user } = await openDialog()
    api.on('POST /api/workspaces', problem(503, 'UNAVAILABLE'))

    await user.type(dialog.getByLabelText('名前'), '開発')
    await user.click(dialog.getByRole('button', { name: '作る' }))

    expect(await dialog.findByRole('alert')).toHaveTextContent('しばらくしてからやり直してください')
    expect(dialog.getByLabelText('名前')).toHaveValue('開発')
  })

  test('送っている途中は_作るを押せない', async () => {
    const { api, dialog, user } = await openDialog()
    api.on('POST /api/workspaces', () => new Promise<never>(() => {}))

    await user.type(dialog.getByLabelText('名前'), '開発')
    await user.click(dialog.getByRole('button', { name: '作る' }))

    expect(dialog.getByRole('button', { name: '作っています…' })).toBeDisabled()
  })

  test('やめると閉じ_フォーカスが開いたボタンに戻る', async () => {
    const { dialog, user } = await openDialog()

    await user.click(dialog.getByRole('button', { name: 'やめる' }))

    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.getByRole('button', { name: 'ワークスペースを作る' })).toHaveFocus()
  })
})

describe('/ と /w/:id の移り先', () => {
  test('参加していれば_最後に開いていたワークスペースのgeneralへ移る', async () => {
    signedIn([DEV, SALES])
    const first = renderApp('/w/8/c/80')
    await findChannelHeading()
    first.unmount()

    renderApp('/')

    await findChannelHeading()
    expect(screen.getByTestId('location')).toHaveTextContent('/w/8/c/80')
  })

  test('覚えていたワークスペースから抜けていれば_一覧の先頭へ移る', async () => {
    signedIn([DEV, SALES])
    const first = renderApp('/w/8/c/80')
    await findChannelHeading()
    first.unmount()
    signedIn([DEV])

    renderApp('/')

    await findChannelHeading()
    expect(screen.getByTestId('location')).toHaveTextContent('/w/7/c/70')
  })

  test('ほかの人がこのブラウザで開いていたワークスペースは_使わない', async () => {
    signedIn([DEV, SALES], BOB)
    const first = renderApp('/w/8/c/80')
    await findChannelHeading()
    first.unmount()
    signedIn([DEV, SALES], ALICE)

    renderApp('/')

    await findChannelHeading()
    expect(screen.getByTestId('location')).toHaveTextContent('/w/7/c/70')
  })

  test('/w/:id は_そのワークスペースのgeneralへ移る', async () => {
    signedIn([DEV, SALES])
    renderApp('/w/8')

    await findChannelHeading()
    expect(screen.getByTestId('location')).toHaveTextContent('/w/8/c/80')
  })

  test.each([
    ['参加していないワークスペース', '/w/9'],
    ['参加していないワークスペースのチャンネル', '/w/9/c/90'],
    ['generalでないチャンネル', '/w/7/c/71'],
    ['ほかのワークスペースのgeneral', '/w/7/c/80'],
  ])('%sはS-90を出す', async (_, path) => {
    // チャンネルの一覧に無い（見えない・ほかのワークスペースの）ものは S-90
    signedIn([DEV, SALES]).on('GET /api/workspaces/7/channels', {
      status: 200,
      body: [
        {
          conversationId: 70,
          name: 'general',
          description: '',
          isPrivate: false,
          isGeneral: true,
          memberCount: 1,
          joined: true,
        },
      ],
    })
    renderApp(path)

    expect(
      await screen.findByRole('heading', { level: 1, name: '見つかりません' }),
    ).toBeInTheDocument()
  })
})

describe('ワークスペースの枠', () => {
  test('AC-F13-1 切替には参加しているものだけが出て_今のものに印が付き_選ぶと切り替わる', async () => {
    signedIn([DEV, SALES])
    const { user } = renderApp('/w/7/c/70')
    await findChannelHeading()

    const menu = await openSwitcher(user)
    expect(menu.getAllByRole('link').map((link) => link.textContent)).toEqual([
      '開発',
      '営業',
      'ワークスペースの設定',
    ])
    expect(menu.getByRole('link', { name: '開発' })).toHaveAttribute('aria-current', 'page')
    expect(menu.getByRole('link', { name: '営業' })).not.toHaveAttribute('aria-current')
    await user.click(menu.getByRole('link', { name: '営業' }))

    await waitFor(() => expect(switcherButton()).toHaveTextContent('営業'))
    expect(screen.getByTestId('location')).toHaveTextContent('/w/8/c/80')
    expect(screen.queryByRole('list', { name: 'ワークスペース' })).toBeNull()
  })

  test('切替から_ワークスペースを作れる', async () => {
    const api = signedIn([DEV])
    api.on('POST /api/workspaces', () => {
      api.on('GET /api/workspaces', { status: 200, body: [DEV, SALES] })
      return { status: 201, body: SALES }
    })
    const { user } = renderApp('/w/7/c/70')
    await findChannelHeading()

    const menu = await openSwitcher(user)
    await user.click(menu.getByRole('button', { name: 'ワークスペースを作る' }))
    const dialog = within(screen.getByRole('dialog', { name: 'ワークスペースを作る' }))
    await user.type(dialog.getByLabelText('名前'), '営業')
    await user.click(dialog.getByRole('button', { name: '作る' }))

    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/w/8/c/80'))
    const after = await openSwitcher(user)
    expect(after.getAllByRole('link').map((link) => link.textContent)).toEqual([
      '開発',
      '営業',
      'ワークスペースの設定',
    ])
  })

  test('切替のメニューは_中にフォーカスがあってもEscで閉じ_ボタンにフォーカスが戻る', async () => {
    signedIn([DEV])
    const { user } = renderApp('/w/7/c/70')
    await findChannelHeading()

    const menu = await openSwitcher(user)
    expect(switcherButton()).toHaveAttribute('aria-expanded', 'true')
    // 一覧の中へフォーカスを移してから閉じる（ボタンにフォーカスが残ったままだと、戻したかが分からない）
    await user.tab()
    expect(menu.getByRole('link', { name: '開発' })).toHaveFocus()
    await user.keyboard('{Escape}')

    expect(screen.queryByRole('list', { name: 'ワークスペース' })).toBeNull()
    expect(switcherButton()).toHaveAttribute('aria-expanded', 'false')
    expect(switcherButton()).toHaveFocus()
  })

  test('切替から開いたD-01をやめると_切替のボタンにフォーカスが戻る', async () => {
    signedIn([DEV])
    const { user } = renderApp('/w/7/c/70')
    await findChannelHeading()

    const menu = await openSwitcher(user)
    await user.click(menu.getByRole('button', { name: 'ワークスペースを作る' }))
    const dialog = within(screen.getByRole('dialog', { name: 'ワークスペースを作る' }))
    await user.click(dialog.getByRole('button', { name: 'やめる' }))

    expect(screen.queryByRole('dialog')).toBeNull()
    expect(switcherButton()).toHaveFocus()
  })

  test('一覧の読み直しに失敗しても_開いている画面と書きかけの入力はそのまま', async () => {
    let fail = false
    signedIn(() => (fail ? problem(503, 'UNAVAILABLE') : { status: 200, body: [DEV] }))
    const { user, queryClient } = renderApp('/w/7/c/70')
    await findChannelHeading()
    const menu = await openSwitcher(user)
    await user.click(menu.getByRole('button', { name: 'ワークスペースを作る' }))
    const dialog = within(screen.getByRole('dialog', { name: 'ワークスペースを作る' }))
    await user.type(dialog.getByLabelText('名前'), '書きかけ')

    // ウィンドウに戻ったときなどの、裏での読み直しが失敗する
    fail = true
    await queryClient.refetchQueries({ queryKey: ['workspaces'] })
    await waitFor(() => expect(queryClient.getQueryState(['workspaces'])?.status).toBe('error'))

    expect(screen.getByRole('heading', { level: 1, name: '# general' })).toBeInTheDocument()
    expect(dialog.getByLabelText('名前')).toHaveValue('書きかけ')
    expect(screen.queryByRole('button', { name: 'もう一度試す' })).toBeNull()
  })

  test('切替のメニューは_外を押すと閉じる', async () => {
    signedIn([DEV])
    const { user } = renderApp('/w/7/c/70')
    await findChannelHeading()

    await openSwitcher(user)
    await user.click(await findChannelHeading())

    expect(screen.queryByRole('list', { name: 'ワークスペース' })).toBeNull()
  })

  test('開いたチャンネルの見出しにフォーカスを移す', async () => {
    signedIn([DEV])
    renderApp('/w/7/c/70')

    expect(await findChannelHeading()).toHaveFocus()
  })

  test('自分のメニューからログアウトすると_戻り先を付けずにS-01へ移り_次の人には前の人の一覧を出さない', async () => {
    let me: unknown = ALICE
    const api = fakeApi()
      .on('GET /api/me', () =>
        me === null ? problem(401, 'UNAUTHENTICATED') : { status: 200, body: me },
      )
      .on('GET /api/workspaces', () => ({ status: 200, body: me === ALICE ? [DEV] : [] }))
      .on('POST /api/auth/logout', () => {
        me = null
        return { status: 204 }
      })
      .on('POST /api/auth/login', () => {
        me = BOB
        return { status: 200, body: BOB }
      })
    const { user } = renderApp('/w/7/c/70')
    await findChannelHeading()

    await user.click(screen.getByRole('button', { name: /自分のメニュー/ }))
    await user.click(screen.getByRole('button', { name: 'ログアウト' }))

    expect(await screen.findByRole('heading', { level: 1, name: 'ログイン' })).toBeInTheDocument()
    expect(screen.getByTestId('location')).toHaveTextContent(/^\/login$/)
    await user.type(screen.getByLabelText('ユーザーID'), 'bob')
    await user.type(screen.getByLabelText('パスワード'), 'secret123')
    await user.click(screen.getByRole('button', { name: 'ログイン' }))
    expect(
      await screen.findByRole('heading', { level: 1, name: 'ワークスペースがありません' }),
    ).toBeInTheDocument()
    expect(api.calls.filter((c) => c.path === '/api/workspaces')).toHaveLength(2)
  })

  test('自分のメニューのログアウトに失敗したら_理由を出す', async () => {
    signedIn([DEV]).on('POST /api/auth/logout', problem(503, 'UNAVAILABLE'))
    const { user } = renderApp('/w/7/c/70')
    await findChannelHeading()

    await user.click(screen.getByRole('button', { name: /自分のメニュー/ }))
    await user.click(screen.getByRole('button', { name: 'ログアウト' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('しばらくしてからやり直してください')
  })

  test('自分のメニューに表示名を出し_設定へ移れる', async () => {
    signedIn([DEV])
    const { user } = renderApp('/w/7/c/70')
    await findChannelHeading()

    const button = screen.getByRole('button', { name: /自分のメニュー/ })
    expect(button).toHaveTextContent('アリス')
    await user.click(button)
    await user.click(screen.getByRole('link', { name: 'アカウントの設定' }))

    expect(
      await screen.findByRole('heading', { level: 1, name: 'アカウントの設定' }),
    ).toBeInTheDocument()
  })
})

describe('640px 未満のサイドバー（見え方は E2E で確かめる）', () => {
  function openButton() {
    return screen.getByRole('button', { name: 'サイドバーを開く' })
  }

  test('左上のボタンで開いて閉じるボタンへフォーカスを移し_閉じると開くボタンへ戻る', async () => {
    signedIn([DEV])
    const { user } = renderApp('/w/7/c/70')
    await findChannelHeading()
    expect(openButton()).toHaveAttribute('aria-expanded', 'false')

    await user.click(openButton())
    expect(openButton()).toHaveAttribute('aria-expanded', 'true')
    const close = screen.getByRole('button', { name: 'サイドバーを閉じる' })
    expect(close).toHaveFocus()
    await user.click(close)

    expect(openButton()).toHaveAttribute('aria-expanded', 'false')
    expect(openButton()).toHaveFocus()
  })

  test('開いているときは_Escで閉じる', async () => {
    signedIn([DEV])
    const { user } = renderApp('/w/7/c/70')
    await findChannelHeading()
    await user.click(openButton())

    await user.keyboard('{Escape}')

    expect(openButton()).toHaveAttribute('aria-expanded', 'false')
    expect(openButton()).toHaveFocus()
  })

  test('中の切替のメニューが開いていれば_Escはメニューだけを閉じる', async () => {
    signedIn([DEV])
    const { user } = renderApp('/w/7/c/70')
    await findChannelHeading()
    await user.click(openButton())
    await openSwitcher(user)

    await user.keyboard('{Escape}')
    expect(screen.queryByRole('list', { name: 'ワークスペース' })).toBeNull()
    expect(openButton()).toHaveAttribute('aria-expanded', 'true')

    await user.keyboard('{Escape}')
    expect(openButton()).toHaveAttribute('aria-expanded', 'false')
  })

  test('サイドバーのリンクで移ると閉じ_今の画面のリンクなら開くボタンへフォーカスを戻す', async () => {
    signedIn([DEV]).on('GET /api/workspaces/7/members', { status: 200, body: [] })
    const { user } = renderApp('/w/7/c/70')
    await findChannelHeading()
    await user.click(openButton())
    const nav = within(screen.getByRole('navigation', { name: 'サイドバー' }))

    await user.click(nav.getByRole('link', { name: '# general' }))
    expect(openButton()).toHaveAttribute('aria-expanded', 'false')
    expect(openButton()).toHaveFocus()

    await user.click(openButton())
    await user.click(nav.getByRole('link', { name: /メンバー/ }))
    expect(await screen.findByRole('heading', { level: 1, name: 'メンバー' })).toBeInTheDocument()
    expect(openButton()).toHaveAttribute('aria-expanded', 'false')
  })
})
