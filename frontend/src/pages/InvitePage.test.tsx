import { screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { clearCookies, fakeApi, problem } from '../test/fakeApi'
import { renderApp } from '../test/renderApp'

const ALICE = { id: 1, username: 'alice', displayName: 'アリス', statusText: '', avatarUrl: null }
const DEV = { id: 7, name: '開発', role: 'member', generalChannelId: 70 }
const PREVIEW = { workspaceId: 7, name: '開発', memberCount: 3 }

beforeEach(() => {
  clearCookies()
  localStorage.clear()
  document.cookie = 'XSRF-TOKEN=t; path=/'
})

afterEach(() => {
  vi.unstubAllGlobals()
})

function findInviteHeading() {
  return screen.findByRole('heading', { level: 1, name: 'ワークスペースへの招待' })
}

describe('S-03 招待', () => {
  test('AC-F12-1 ログインしていて参加していなければ_名前とメンバーの数を出し_参加するとgeneralが開く', async () => {
    let joined = false
    const api = fakeApi()
      .on('GET /api/me', { status: 200, body: ALICE })
      .on('GET /api/invites/abc', () => ({ status: 200, body: { ...PREVIEW, joined } }))
      .on('GET /api/workspaces', () => ({ status: 200, body: joined ? [DEV] : [] }))
      .on('POST /api/invites/abc/acceptance', () => {
        joined = true
        return { status: 200, body: DEV }
      })
    const { user } = renderApp('/invite/abc')

    expect(await findInviteHeading()).toBeInTheDocument()
    await waitFor(() => expect(document.title).toBe('ワークスペースへの招待 | Slack風チャット'))
    expect(screen.getByText('開発')).toBeInTheDocument()
    expect(screen.getByText('メンバー 3人')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '参加する' }))

    expect(await screen.findByRole('heading', { level: 1, name: '# general' })).toBeInTheDocument()
    expect(screen.getByTestId('location')).toHaveTextContent('/w/7/c/70')
    expect(api.calls.filter((c) => c.path === '/api/invites/abc/acceptance')).toHaveLength(1)
  })

  test('ワークスペースの一覧を読んだあとに開いた招待でも_参加すると一覧の読み直しを待たずにgeneralが開く', async () => {
    const SALES = { id: 8, name: '営業', role: 'member', generalChannelId: 80 }
    let joined = false
    fakeApi()
      .on('GET /api/me', { status: 200, body: ALICE })
      .on('GET /api/invites/abc', {
        status: 200,
        body: { ...PREVIEW, workspaceId: 8, name: '営業', joined: false },
      })
      // 参加したあとの読み直しは、返ってこない
      .on('GET /api/workspaces', () =>
        joined ? new Promise<never>(() => {}) : { status: 200, body: [DEV] },
      )
      .on('POST /api/invites/abc/acceptance', () => {
        joined = true
        return { status: 200, body: SALES }
      })
    const { user, navigate } = renderApp('/w/7/c/70')
    await screen.findByRole('heading', { level: 1, name: '# general' })
    navigate('/invite/abc')

    await user.click(await screen.findByRole('button', { name: '参加する' }))

    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/w/8/c/80'))
    expect(screen.getByRole('heading', { level: 1, name: '# general' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { level: 1, name: '見つかりません' })).toBeNull()
  })

  test('自分の情報より先に招待を読み終えても_ログイン済みの人にログインして参加を出さない', async () => {
    let respondMe: (response: { status: number; body: unknown }) => void = () => {}
    fakeApi()
      .on('GET /api/me', () => new Promise((resolve) => (respondMe = resolve)))
      .on('GET /api/invites/abc', { status: 200, body: { ...PREVIEW, joined: false } })
    const { queryClient } = renderApp('/invite/abc')

    // 招待を読み終え、自分の情報はまだのとき
    await waitFor(() => expect(queryClient.getQueryData(['invite', 'abc'])).toBeDefined())
    expect(screen.queryByRole('link', { name: 'ログインして参加' })).toBeNull()
    respondMe({ status: 200, body: ALICE })

    expect(await screen.findByRole('button', { name: '参加する' })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'ログインして参加' })).toBeNull()
  })

  test('自分の情報を読めなければ_理由ともう一度試すを出し_ログインして参加は出さない', async () => {
    let fail = true
    fakeApi()
      .on('GET /api/me', () => (fail ? problem(503, 'UNAVAILABLE') : { status: 200, body: ALICE }))
      .on('GET /api/invites/abc', { status: 200, body: { ...PREVIEW, joined: false } })
    const { user } = renderApp('/invite/abc')

    expect(await screen.findByRole('alert')).toHaveTextContent('しばらくしてからやり直してください')
    expect(screen.queryByRole('link', { name: 'ログインして参加' })).toBeNull()
    fail = false
    await user.click(screen.getByRole('button', { name: 'もう一度試す' }))

    expect(await screen.findByRole('button', { name: '参加する' })).toBeInTheDocument()
  })

  test('参加したあとにアプリの中で同じリンクを開き直しても_古い参加するを出さない', async () => {
    let joined = false
    fakeApi()
      .on('GET /api/me', { status: 200, body: ALICE })
      // 参加したあとの読み直しは、返ってこない
      .on('GET /api/invites/abc', () =>
        joined ? new Promise<never>(() => {}) : { status: 200, body: { ...PREVIEW, joined } },
      )
      .on('GET /api/workspaces', { status: 200, body: [DEV] })
      .on('POST /api/invites/abc/acceptance', () => {
        joined = true
        return { status: 200, body: DEV }
      })
    const { user, navigate } = renderApp('/invite/abc')
    await user.click(await screen.findByRole('button', { name: '参加する' }))
    await screen.findByRole('heading', { level: 1, name: '# general' })

    navigate('/invite/abc')

    expect(await screen.findByRole('status')).toHaveTextContent('読み込み中')
    expect(screen.queryByRole('button', { name: '参加する' })).toBeNull()
  })

  test('AC-F12-3 参加済みなら_参加せずにそのワークスペースへ移る', async () => {
    const api = fakeApi()
      .on('GET /api/me', { status: 200, body: ALICE })
      .on('GET /api/invites/abc', { status: 200, body: { ...PREVIEW, joined: true } })
      .on('GET /api/workspaces', { status: 200, body: [DEV] })
    renderApp('/invite/abc')

    expect(await screen.findByRole('heading', { level: 1, name: '# general' })).toBeInTheDocument()
    expect(screen.getByTestId('location')).toHaveTextContent('/w/7/c/70')
    expect(api.calls.some((c) => c.method === 'POST')).toBe(false)
  })

  test.each([
    ['ログインしている', { status: 200, body: ALICE }],
    ['ログインしていない', problem(401, 'UNAUTHENTICATED')],
  ])('AC-F12-4 使えないリンクは_%s人にも同じ案内を出す', async (_, me) => {
    fakeApi().on('GET /api/me', me).on('GET /api/invites/abc', problem(404, 'NOT_FOUND'))
    renderApp('/invite/abc')

    expect(
      await screen.findByText(
        'この招待リンクは使えません。新しいリンクを、オーナーに頼んでください',
      ),
    ).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '参加する' })).toBeNull()
    expect(screen.getByRole('link', { name: 'はじめの画面へ' })).toHaveAttribute('href', '/')
  })

  test('AC-F12-2 ログインしていなければ_ログインか登録で参加でき_ログインすると招待に戻って参加できる', async () => {
    let loggedIn = false
    fakeApi()
      .on('GET /api/me', () =>
        loggedIn ? { status: 200, body: ALICE } : problem(401, 'UNAUTHENTICATED'),
      )
      .on('GET /api/invites/abc', () => ({
        status: 200,
        body: { ...PREVIEW, joined: loggedIn ? false : null },
      }))
      .on('POST /api/auth/login', () => {
        loggedIn = true
        return { status: 200, body: ALICE }
      })
    const { user } = renderApp('/invite/abc')

    expect(await findInviteHeading()).toBeInTheDocument()
    expect(screen.getByText('開発')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '参加する' })).toBeNull()
    expect(screen.getByRole('link', { name: '登録して参加' })).toHaveAttribute(
      'href',
      '/signup?next=%2Finvite%2Fabc',
    )
    await user.click(screen.getByRole('link', { name: 'ログインして参加' }))
    expect(screen.getByTestId('location')).toHaveTextContent('/login?next=%2Finvite%2Fabc')
    await user.type(screen.getByLabelText('ユーザーID'), 'alice')
    await user.type(screen.getByLabelText('パスワード'), 'secret123')
    await user.click(screen.getByRole('button', { name: 'ログイン' }))

    expect(await screen.findByRole('button', { name: '参加する' })).toBeInTheDocument()
    expect(screen.getByTestId('location')).toHaveTextContent(/^\/invite\/abc$/)
  })

  test('参加する前にリンクが使えなくなっていたら_案内を出す', async () => {
    fakeApi()
      .on('GET /api/me', { status: 200, body: ALICE })
      .on('GET /api/invites/abc', { status: 200, body: { ...PREVIEW, joined: false } })
      .on('POST /api/invites/abc/acceptance', problem(404, 'NOT_FOUND'))
    const { user } = renderApp('/invite/abc')

    await user.click(await screen.findByRole('button', { name: '参加する' }))

    expect(
      await screen.findByText(
        'この招待リンクは使えません。新しいリンクを、オーナーに頼んでください',
      ),
    ).toBeInTheDocument()
    expect(screen.queryByText('開発')).toBeNull()
  })

  test('参加の通信に失敗したら_理由を出し_もう一度押せる', async () => {
    fakeApi()
      .on('GET /api/me', { status: 200, body: ALICE })
      .on('GET /api/invites/abc', { status: 200, body: { ...PREVIEW, joined: false } })
      .on('POST /api/invites/abc/acceptance', problem(503, 'UNAVAILABLE'))
    const { user } = renderApp('/invite/abc')

    await user.click(await screen.findByRole('button', { name: '参加する' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('しばらくしてからやり直してください')
    expect(screen.getByRole('button', { name: '参加する' })).toBeEnabled()
  })

  test('リンクを読めなければ_理由ともう一度試すを出し_試すと読み直す', async () => {
    let fail = true
    fakeApi()
      .on('GET /api/me', { status: 200, body: ALICE })
      .on('GET /api/invites/abc', () =>
        fail ? problem(503, 'UNAVAILABLE') : { status: 200, body: { ...PREVIEW, joined: false } },
      )
    const { user } = renderApp('/invite/abc')

    expect(await screen.findByRole('alert')).toHaveTextContent('しばらくしてからやり直してください')
    fail = false
    await user.click(screen.getByRole('button', { name: 'もう一度試す' }))

    await waitFor(() =>
      expect(screen.getByRole('button', { name: '参加する' })).toBeInTheDocument(),
    )
  })

  test('トークンに使えない文字が入っていても_URLとして正しく送る', async () => {
    const api = fakeApi()
      .on('GET /api/me', { status: 200, body: ALICE })
      .on('GET /api/invites/a%2Fb', problem(404, 'NOT_FOUND'))
    renderApp('/invite/a%2Fb')

    expect(
      await screen.findByText(
        'この招待リンクは使えません。新しいリンクを、オーナーに頼んでください',
      ),
    ).toBeInTheDocument()
    expect(api.calls.some((c) => c.path === '/api/invites/a%2Fb')).toBe(true)
  })
})
