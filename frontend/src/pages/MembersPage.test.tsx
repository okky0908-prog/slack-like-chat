import { screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { clearCookies, fakeApi, problem, type FakeResponse } from '../test/fakeApi'
import { renderApp } from '../test/renderApp'

const ALICE = { id: 1, username: 'alice', displayName: 'アリス', statusText: '', avatarUrl: null }

const DEV = { id: 7, name: '開発', role: 'owner', generalChannelId: 70 }
const SALES = { id: 8, name: '営業', role: 'member', generalChannelId: 80 }

const OWNER_ROW = { ...ALICE, statusText: '在宅', role: 'owner' }
const BOB_ROW = {
  id: 2,
  username: 'bob',
  displayName: 'ボブ',
  statusText: '会議中',
  avatarUrl: '/api/users/2/avatar?v=abc',
  role: 'member',
}
const CAROL_ROW = {
  id: 3,
  username: 'carol',
  displayName: 'キャロル',
  statusText: '',
  avatarUrl: null,
  role: 'member',
}

beforeEach(() => {
  clearCookies()
  localStorage.clear()
  document.cookie = 'XSRF-TOKEN=t; path=/'
})

afterEach(() => {
  vi.unstubAllGlobals()
})

function signedIn(
  workspaces: unknown[] | (() => FakeResponse),
  members: unknown[] | (() => FakeResponse) = [OWNER_ROW, BOB_ROW, CAROL_ROW],
) {
  return fakeApi()
    .on('GET /api/me', { status: 200, body: ALICE })
    .on(
      'GET /api/workspaces',
      typeof workspaces === 'function' ? workspaces : { status: 200, body: workspaces },
    )
    .on(
      'GET /api/workspaces/7/members',
      typeof members === 'function' ? members : { status: 200, body: members },
    )
}

async function openMembers() {
  const view = renderApp('/w/7/members')
  await screen.findByRole('heading', { level: 1, name: 'メンバー' })
  return view
}

/** 一覧の行（読み終わるまで待つ） */
async function rows() {
  const list = await screen.findByRole('list', { name: 'メンバー一覧' })
  return within(list).getAllByRole('listitem')
}

function names(items: HTMLElement[]) {
  return items.map((item) => within(item).getByTestId('member-name').textContent)
}

describe('S-23 を開く', () => {
  test('サイドバーのメンバーから開き_今の画面に印が付く', async () => {
    signedIn([DEV])
    const { user } = renderApp('/w/7/c/70')
    await screen.findByRole('heading', { level: 1, name: '# general' })

    await user.click(screen.getByRole('link', { name: 'メンバー' }))

    await waitFor(() =>
      expect(screen.getByRole('heading', { level: 1, name: 'メンバー' })).toHaveFocus(),
    )
    expect(screen.getByTestId('location')).toHaveTextContent('/w/7/members')
    expect(screen.getByRole('link', { name: 'メンバー' })).toHaveAttribute('aria-current', 'page')
    await waitFor(() => expect(document.title).toBe('メンバー | 開発 | Slack風チャット'))
  })

  test('参加していないワークスペースのメンバーは_S-90', async () => {
    signedIn([SALES])
    renderApp('/w/7/members')

    expect(
      await screen.findByRole('heading', { level: 1, name: '見つかりません' }),
    ).toBeInTheDocument()
  })

  test('一覧を読めなければ_理由ともう一度試すを出し_試すと読み直す', async () => {
    let fail = true
    signedIn([DEV], () => (fail ? problem(503, 'UNAVAILABLE') : { status: 200, body: [OWNER_ROW] }))
    const { user } = await openMembers()

    expect(await screen.findByRole('alert')).toHaveTextContent('しばらくしてからやり直してください')
    fail = false
    await user.click(screen.getByRole('button', { name: 'もう一度試す' }))

    expect(await rows()).toHaveLength(1)
  })
})

describe('一覧', () => {
  test('AC-F14-1 全員のアバター・表示名・ユーザーID・役割・ステータスを_サーバーの並びのまま出す', async () => {
    signedIn([DEV])
    await openMembers()

    const items = await rows()
    expect(names(items)).toEqual(['アリス', 'ボブ', 'キャロル'])
    expect(screen.getByText('3人')).toBeInTheDocument()
    const [owner, bob, carol] = items.map((item) => within(item))
    expect(owner.getByText('@alice')).toBeInTheDocument()
    expect(owner.getByText('オーナー')).toBeInTheDocument()
    expect(owner.getByText('在宅')).toBeInTheDocument()
    expect(bob.getByText('@bob')).toBeInTheDocument()
    expect(bob.getByText('会議中')).toBeInTheDocument()
    expect(bob.queryByText('オーナー')).toBeNull()
    expect(bob.getByTestId('avatar').querySelector('img')).toHaveAttribute(
      'src',
      '/api/users/2/avatar?v=abc',
    )
    // 画像がなければ、表示名の1文字目
    expect(carol.getByTestId('avatar')).toHaveTextContent('キ')
  })

  test('AC-F14-2 表示名かユーザーIDの一部で絞り込み_合わなければ見つかりませんを出す', async () => {
    signedIn([DEV])
    const { user } = await openMembers()
    await rows()

    await user.type(screen.getByLabelText('絞り込み'), 'ャロ')
    expect(names(await rows())).toEqual(['キャロル'])
    expect(screen.getByText('3人中 1人')).toBeInTheDocument()

    await user.clear(screen.getByLabelText('絞り込み'))
    await user.type(screen.getByLabelText('絞り込み'), 'BO')
    expect(names(await rows())).toEqual(['ボブ'])

    await user.type(screen.getByLabelText('絞り込み'), 'xyz')
    expect(screen.getByText('見つかりません')).toBeInTheDocument()
    expect(screen.queryByRole('list', { name: 'メンバー一覧' })).toBeNull()
  })
})

describe('キック', () => {
  test('AC-F15-1 オーナーには自分のほかの行にキックを出し_メンバーには出さない', async () => {
    signedIn([DEV])
    const first = await openMembers()
    const items = await rows()

    expect(within(items[0]).queryByRole('button', { name: /をキック/ })).toBeNull()
    expect(within(items[1]).getByRole('button', { name: 'ボブ をキック' })).toBeInTheDocument()
    expect(within(items[2]).getByRole('button', { name: 'キャロル をキック' })).toBeInTheDocument()
    first.unmount()

    signedIn([{ ...DEV, role: 'member' }])
    await openMembers()
    await rows()
    expect(screen.queryByRole('button', { name: /をキック/ })).toBeNull()
  })

  test('AC-F15-1 確かめてからキックし_招待リンクも使えなくなることを示し_一覧を読み直す', async () => {
    let members = [OWNER_ROW, BOB_ROW, CAROL_ROW]
    const api = signedIn([DEV], () => ({ status: 200, body: members })).on(
      'DELETE /api/workspaces/7/members/2',
      () => {
        members = [OWNER_ROW, CAROL_ROW]
        return { status: 204 }
      },
    )
    const { user } = await openMembers()
    await rows()

    await user.click(screen.getByRole('button', { name: 'ボブ をキック' }))
    const dialog = within(screen.getByRole('dialog', { name: 'メンバーをキックする' }))
    expect(
      dialog.getByText(
        'ボブ さんは、すぐにこのワークスペースを見られなくなります。今の招待リンクも使えなくなります。新しいリンクを発行すれば、また招待できます。',
      ),
    ).toBeInTheDocument()
    expect(api.calls.some((c) => c.method === 'DELETE')).toBe(false)
    await user.click(dialog.getByRole('button', { name: 'キックする' }))

    await waitFor(async () => expect(names(await rows())).toEqual(['アリス', 'キャロル']))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(api.calls.filter((c) => c.method === 'DELETE')).toHaveLength(1)
    // 押したボタンの行は消えるので、見出しへフォーカスを移す
    expect(screen.getByRole('heading', { level: 1, name: 'メンバー' })).toHaveFocus()
  })

  test('やめると_何もせずに閉じ_押したボタンへフォーカスを戻す', async () => {
    const api = signedIn([DEV])
    const { user } = await openMembers()
    await rows()

    await user.click(screen.getByRole('button', { name: 'ボブ をキック' }))
    await user.click(
      within(screen.getByRole('dialog', { name: 'メンバーをキックする' })).getByRole('button', {
        name: 'やめる',
      }),
    )

    expect(screen.queryByRole('dialog')).toBeNull()
    expect(api.calls.some((c) => c.method === 'DELETE')).toBe(false)
    expect(screen.getByRole('button', { name: 'ボブ をキック' })).toHaveFocus()
  })

  test('相手がもうメンバーでなければ_理由を出し_一覧を読み直す', async () => {
    let members = [OWNER_ROW, BOB_ROW]
    signedIn([DEV], () => ({ status: 200, body: members })).on(
      'DELETE /api/workspaces/7/members/2',
      () => {
        members = [OWNER_ROW]
        return problem(404, 'NOT_FOUND')
      },
    )
    const { user } = await openMembers()
    await rows()

    await user.click(screen.getByRole('button', { name: 'ボブ をキック' }))
    await user.click(
      within(screen.getByRole('dialog', { name: 'メンバーをキックする' })).getByRole('button', {
        name: 'キックする',
      }),
    )

    expect(await screen.findByRole('alert')).toHaveTextContent('その人はもうメンバーではありません')
    expect(screen.queryByRole('dialog')).toBeNull()
    await waitFor(async () => expect(names(await rows())).toEqual(['アリス']))
  })

  test('断られたあとに別の人の確認を開くと_前の失敗を出さない', async () => {
    let members = [OWNER_ROW, BOB_ROW, CAROL_ROW]
    signedIn([DEV], () => ({ status: 200, body: members })).on(
      'DELETE /api/workspaces/7/members/2',
      () => {
        members = [OWNER_ROW, CAROL_ROW]
        return problem(404, 'NOT_FOUND')
      },
    )
    const { user } = await openMembers()
    await rows()
    await user.click(screen.getByRole('button', { name: 'ボブ をキック' }))
    await user.click(
      within(screen.getByRole('dialog', { name: 'メンバーをキックする' })).getByRole('button', {
        name: 'キックする',
      }),
    )
    await waitFor(async () => expect(names(await rows())).toEqual(['アリス', 'キャロル']))

    await user.click(screen.getByRole('button', { name: 'キャロル をキック' }))

    const dialog = screen.getByRole('dialog', { name: 'メンバーをキックする' })
    expect(dialog).toHaveTextContent('キャロル')
    expect(within(dialog).queryByRole('alert')).toBeNull()
  })

  test('オーナーでなくなっていて断られたら_理由を出し_キックを出さなくなり_オーナーの印も読み直す', async () => {
    let role = 'owner'
    signedIn(
      () => ({ status: 200, body: [{ ...DEV, role }] }),
      () => ({
        status: 200,
        body:
          role === 'owner'
            ? [OWNER_ROW, BOB_ROW]
            : [
                { ...BOB_ROW, role: 'owner' },
                { ...OWNER_ROW, role: 'member' },
              ],
      }),
    ).on('DELETE /api/workspaces/7/members/2', () => {
      role = 'member'
      return problem(403, 'FORBIDDEN')
    })
    const { user } = await openMembers()
    await rows()

    await user.click(screen.getByRole('button', { name: 'ボブ をキック' }))
    await user.click(
      within(screen.getByRole('dialog', { name: 'メンバーをキックする' })).getByRole('button', {
        name: 'キックする',
      }),
    )

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'オーナーではなくなったため、できませんでした',
    )
    await waitFor(() => expect(screen.queryByRole('button', { name: /をキック/ })).toBeNull())
    await waitFor(async () => expect(names(await rows())).toEqual(['ボブ', 'アリス']))
    expect((await rows())[0]).toHaveTextContent('オーナー')
  })

  test('通信に失敗したら_確認の中に理由を出し_もう一度押せる', async () => {
    signedIn([DEV]).on('DELETE /api/workspaces/7/members/2', problem(503, 'UNAVAILABLE'))
    const { user } = await openMembers()
    await rows()

    await user.click(screen.getByRole('button', { name: 'ボブ をキック' }))
    const dialog = within(screen.getByRole('dialog', { name: 'メンバーをキックする' }))
    await user.click(dialog.getByRole('button', { name: 'キックする' }))

    expect(await dialog.findByRole('alert')).toHaveTextContent('しばらくしてからやり直してください')
    expect(dialog.getByRole('button', { name: 'キックする' })).toBeEnabled()
  })
})
