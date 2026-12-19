import { screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { request } from '../lib/api/client'
import { clearCookies, fakeApi, problem } from '../test/fakeApi'
import { renderApp } from '../test/renderApp'

const ME = { id: 1, username: 'alice', displayName: 'アリス', statusText: '' }

beforeEach(() => {
  clearCookies()
  document.cookie = 'XSRF-TOKEN=t; path=/'
})

afterEach(() => {
  vi.unstubAllGlobals()
})

async function fillLogin(user: ReturnType<typeof renderApp>['user'], password = 'secret123') {
  await user.type(await screen.findByLabelText('ユーザーID'), 'alice')
  await user.type(screen.getByLabelText('パスワード'), password)
  await user.click(screen.getByRole('button', { name: 'ログイン' }))
}

describe('ログインが要る画面の守り', () => {
  test('読み込み中は_そのことを示す', () => {
    fakeApi().on('GET /api/me', () => new Promise<never>(() => {}))
    renderApp('/')

    expect(screen.getByRole('status')).toHaveTextContent('読み込み中')
  })

  test('ログインしていなければS-01へ移り_ログインすると元の画面に戻る', async () => {
    let loggedIn = false
    fakeApi()
      .on('GET /api/me', () =>
        loggedIn ? { status: 200, body: ME } : problem(401, 'UNAUTHENTICATED'),
      )
      .on('POST /api/auth/login', () => {
        loggedIn = true
        return { status: 200, body: ME }
      })
    const { user } = renderApp('/?tab=a')

    expect(await screen.findByRole('heading', { level: 1, name: 'ログイン' })).toBeInTheDocument()
    // 初めて開いたときは、ログインが切れた案内を出さない
    expect(screen.queryByText('ログインが切れました。もう一度ログインしてください')).toBeNull()
    await fillLogin(user)

    expect(await screen.findByText('アリス さんでログインしています')).toBeInTheDocument()
    expect(screen.getByTestId('location')).toHaveTextContent('/?tab=a')
  })

  test('AC-F02-4 途中でログインが切れたらS-01へ移り_ログインすると元の画面に戻る', async () => {
    let loggedIn = true
    fakeApi()
      .on('GET /api/me', () =>
        loggedIn ? { status: 200, body: ME } : problem(401, 'UNAUTHENTICATED'),
      )
      .on('GET /api/something', problem(401, 'UNAUTHENTICATED'))
      .on('POST /api/auth/login', () => {
        loggedIn = true
        return { status: 200, body: ME }
      })
    const { user } = renderApp('/?tab=b')
    expect(await screen.findByText('アリス さんでログインしています')).toBeInTheDocument()

    // 別のブラウザでパスワードを変えた・期限が切れた、などで、使っている途中の API が 401 になる
    loggedIn = false
    await request('/api/something').catch(() => {})

    expect(await screen.findByRole('heading', { level: 1, name: 'ログイン' })).toBeInTheDocument()
    expect(
      screen.getByText('ログインが切れました。もう一度ログインしてください'),
    ).toBeInTheDocument()
    await fillLogin(user)
    expect(await screen.findByText('アリス さんでログインしています')).toBeInTheDocument()
    expect(screen.getByTestId('location')).toHaveTextContent('/?tab=b')
  })

  test('ログインが切れた案内は_見張る人のいないキャッシュが消されたあとに描き直しても消えない', async () => {
    // 見張る人のいないキャッシュは、決まった時間（既定は5分）で消される。待たずに確かめるため、その時間を0にする
    let loggedIn = true
    fakeApi()
      .on('GET /api/me', () =>
        loggedIn ? { status: 200, body: ME } : problem(401, 'UNAUTHENTICATED'),
      )
      .on('GET /api/something', problem(401, 'UNAUTHENTICATED'))
    const { user, queryClient } = renderApp('/', { gcTime: 0 })
    expect(await screen.findByText('アリス さんでログインしています')).toBeInTheDocument()
    loggedIn = false
    await request('/api/something').catch(() => {})
    expect(
      await screen.findByText('ログインが切れました。もう一度ログインしてください'),
    ).toBeInTheDocument()

    // 見張る人のいない目印を案内のあとに置き、消されるのを待つ。消す処理は置いた順に動くので、
    // 目印が消えた時点で、案内の状態が消されるなら、もう消えている
    queryClient.setQueryData(['sentinel'], true)
    await waitFor(() =>
      expect(queryClient.getQueryCache().find({ queryKey: ['sentinel'] })).toBeUndefined(),
    )
    await user.type(screen.getByLabelText('ユーザーID'), 'a')

    expect(
      screen.getByText('ログインが切れました。もう一度ログインしてください'),
    ).toBeInTheDocument()
  })

  test('ログイン済みでS-01とS-02を開いたら_トップへ移る', async () => {
    fakeApi().on('GET /api/me', { status: 200, body: ME })
    renderApp('/signup')

    expect(await screen.findByText('アリス さんでログインしています')).toBeInTheDocument()
  })

  test('自分の情報を読めなければ_もう一度試せる', async () => {
    let fail = true
    fakeApi().on('GET /api/me', () =>
      fail ? problem(503, 'UNAVAILABLE') : { status: 200, body: ME },
    )
    const { user } = renderApp('/')

    expect(await screen.findByRole('alert')).toHaveTextContent('しばらくしてからやり直してください')
    fail = false
    await user.click(screen.getByRole('button', { name: 'もう一度試す' }))
    expect(await screen.findByText('アリス さんでログインしています')).toBeInTheDocument()
  })
})

describe('S-01 ログイン', () => {
  test('AC-F02-2 違えば_どちらが違うかを教えずに知らせる', async () => {
    fakeApi()
      .on('GET /api/me', problem(401, 'UNAUTHENTICATED'))
      .on('POST /api/auth/login', problem(401, 'BAD_CREDENTIALS'))
    const { user } = renderApp('/login')

    await fillLogin(user, 'wrong')

    expect(await screen.findByRole('alert')).toHaveTextContent('ユーザーID かパスワードが違います')
    expect(screen.getByLabelText('パスワード')).toHaveAccessibleDescription(
      'ユーザーID かパスワードが違います',
    )
  })

  test('AC-F05-2 止まっていれば_あとどのくらいで試せるかを出す', async () => {
    fakeApi()
      .on('GET /api/me', problem(401, 'UNAUTHENTICATED'))
      .on('POST /api/auth/login', {
        ...problem(429, 'LOGIN_LOCKED'),
        headers: { 'Content-Type': 'application/problem+json', 'Retry-After': '840' },
      })
    const { user } = renderApp('/login')

    await fillLogin(user)

    expect(await screen.findByRole('alert')).toHaveTextContent('あと14分で試せます')
  })

  test('送っている間は_ボタンを押せない', async () => {
    fakeApi()
      .on('GET /api/me', problem(401, 'UNAUTHENTICATED'))
      .on('POST /api/auth/login', () => new Promise<never>(() => {}))
    const { user } = renderApp('/login')

    await fillLogin(user)

    expect(await screen.findByRole('button', { name: 'ログイン中…' })).toBeDisabled()
  })

  test('パスワードの表示と非表示を切り替えられる', async () => {
    fakeApi().on('GET /api/me', problem(401, 'UNAUTHENTICATED'))
    const { user } = renderApp('/login')
    const password = await screen.findByLabelText('パスワード')
    expect(password).toHaveAttribute('type', 'password')

    await user.click(screen.getByRole('button', { name: 'パスワードを表示' }))

    expect(password).toHaveAttribute('type', 'text')
    expect(screen.getByRole('button', { name: 'パスワードを表示' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
  })

  test('S-02との行き来で_戻り先を覚えておく', async () => {
    fakeApi().on('GET /api/me', problem(401, 'UNAUTHENTICATED'))
    const { user } = renderApp('/login?next=%2Fw%2F1')

    await user.click(await screen.findByRole('link', { name: '新規登録' }))
    expect(await screen.findByRole('heading', { level: 1, name: '新規登録' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'ログイン' })).toHaveAttribute(
      'href',
      '/login?next=%2Fw%2F1',
    )
  })

  test('外のサイトの戻り先は使わず_トップへ移る', async () => {
    let loggedIn = false
    fakeApi()
      .on('GET /api/me', () =>
        loggedIn ? { status: 200, body: ME } : problem(401, 'UNAUTHENTICATED'),
      )
      .on('POST /api/auth/login', () => {
        loggedIn = true
        return { status: 200, body: ME }
      })
    const { user } = renderApp('/login?next=%2F%2Fevil.example')

    await fillLogin(user)

    expect(await screen.findByText('アリス さんでログインしています')).toBeInTheDocument()
    expect(screen.getByTestId('location')).toHaveTextContent(/^\/$/)
  })
})

describe('S-02 新規登録', () => {
  test('AC-F01-2 決まりの外なら_項目ごとに理由を出す', async () => {
    fakeApi()
      .on('GET /api/me', problem(401, 'UNAUTHENTICATED'))
      .on(
        'POST /api/auth/signup',
        problem(400, 'VALIDATION_ERROR', {
          errors: [
            { field: 'username', code: 'TOO_SHORT' },
            { field: 'password', code: 'TOO_LONG' },
          ],
        }),
      )
    const { user } = renderApp('/signup')

    await user.type(await screen.findByLabelText('ユーザーID'), 'abc')
    await user.type(screen.getByLabelText('パスワード'), 'x')
    await user.click(screen.getByRole('button', { name: '登録' }))

    const username = screen.getByLabelText('ユーザーID')
    await waitFor(() => expect(username).toHaveAttribute('aria-invalid', 'true'))
    expect(username).toHaveAccessibleDescription(
      expect.stringContaining('ユーザーID は4文字以上にしてください'),
    )
    expect(screen.getByLabelText('パスワード')).toHaveAccessibleDescription(
      expect.stringContaining('パスワードは72文字以内にしてください'),
    )
    expect(username).toHaveFocus()
  })

  test('AC-F01-3 使われているユーザーIDなら_そのことを出す', async () => {
    fakeApi()
      .on('GET /api/me', problem(401, 'UNAUTHENTICATED'))
      .on('POST /api/auth/signup', problem(409, 'USERNAME_TAKEN'))
    const { user } = renderApp('/signup')

    await user.type(await screen.findByLabelText('ユーザーID'), 'alice')
    await user.type(screen.getByLabelText('パスワード'), 'secret123')
    await user.click(screen.getByRole('button', { name: '登録' }))

    expect(await screen.findByText('このユーザーID は使われています')).toBeInTheDocument()
  })

  test('AC-F01-1 登録すると_ログインした状態でトップへ移る', async () => {
    let loggedIn = false
    const api = fakeApi()
      .on('GET /api/me', () =>
        loggedIn ? { status: 200, body: ME } : problem(401, 'UNAUTHENTICATED'),
      )
      .on('POST /api/auth/signup', () => {
        loggedIn = true
        return { status: 201, body: ME }
      })
    const { user } = renderApp('/signup')

    await user.type(await screen.findByLabelText('ユーザーID'), 'alice')
    await user.type(screen.getByLabelText('パスワード'), 'secret123')
    await user.click(screen.getByRole('button', { name: '登録' }))

    expect(await screen.findByText('アリス さんでログインしています')).toBeInTheDocument()
    expect(api.calls.find((c) => c.path === '/api/auth/signup')?.body).toEqual({
      username: 'alice',
      password: 'secret123',
    })
  })

  test('あとから変えられないことと_忘れても再設定できないことを示す', async () => {
    fakeApi().on('GET /api/me', problem(401, 'UNAUTHENTICATED'))
    renderApp('/signup')

    expect(await screen.findByLabelText('ユーザーID')).toHaveAccessibleDescription(
      expect.stringContaining('あとから変えられません'),
    )
    expect(screen.getByLabelText('パスワード')).toHaveAccessibleDescription(
      expect.stringContaining('忘れると再設定できません'),
    )
  })

  test('通信に失敗したら_そのことを出す', async () => {
    fakeApi().on('GET /api/me', problem(401, 'UNAUTHENTICATED'))
    const { user } = renderApp('/signup')
    await screen.findByLabelText('ユーザーID')
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>().mockRejectedValue(new TypeError('Failed to fetch')),
    )

    await user.type(screen.getByLabelText('ユーザーID'), 'alice')
    await user.type(screen.getByLabelText('パスワード'), 'secret123')
    await user.click(screen.getByRole('button', { name: '登録' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('通信に失敗しました')
  })
})

describe('トップ（仮）', () => {
  test('ログアウトすると_S-01へ移る', async () => {
    let loggedIn = true
    fakeApi()
      .on('GET /api/me', () =>
        loggedIn ? { status: 200, body: ME } : problem(401, 'UNAUTHENTICATED'),
      )
      .on('POST /api/auth/logout', () => {
        loggedIn = false
        return { status: 204 }
      })
    const { user } = renderApp('/')

    await user.click(await screen.findByRole('button', { name: 'ログアウト' }))

    expect(await screen.findByRole('heading', { level: 1, name: 'ログイン' })).toBeInTheDocument()
    // 自分でログアウトしたときは、ログインが切れた案内を出さない
    expect(screen.queryByText('ログインが切れました。もう一度ログインしてください')).toBeNull()
  })
})

test('S-90 知らないURLは_見つからないことと_トップへのリンクを出す', async () => {
  fakeApi().on('GET /api/me', problem(401, 'UNAUTHENTICATED'))
  renderApp('/no/such/page')

  expect(
    await screen.findByRole('heading', { level: 1, name: '見つかりません' }),
  ).toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'はじめの画面へ' })).toHaveAttribute('href', '/')
})
