import { screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { clearCookies, fakeApi, problem } from '../test/fakeApi'
import { renderApp } from '../test/renderApp'

const ME = {
  id: 1,
  username: 'alice',
  displayName: 'アリス',
  statusText: '',
  avatarUrl: null as string | null,
}

const LOCKED = {
  ...problem(429, 'LOGIN_LOCKED'),
  headers: { 'Content-Type': 'application/problem+json', 'Retry-After': '840' },
}

beforeEach(() => {
  clearCookies()
  document.cookie = 'XSRF-TOKEN=t; path=/'
})

afterEach(() => {
  vi.unstubAllGlobals()
})

/**
 * S-31 を開く。ログアウト・退会のあとは、自分の情報を 401 にする。
 * 退会の前の確認は、オーナーのワークスペースがない応答にし、読み終わって退会のボタンを押せるようになるまで待つ
 */
async function openAccount() {
  let loggedIn = true
  const api = fakeApi()
    .on('GET /api/me', () =>
      loggedIn ? { status: 200, body: ME } : problem(401, 'UNAUTHENTICATED'),
    )
    .on('GET /api/me/withdrawal', {
      status: 200,
      body: { ownedWorkspaces: [], vanishingChannels: [] },
    })
  const view = renderApp('/settings/account')
  await screen.findByRole('heading', { level: 1, name: 'アカウントの設定' })
  await waitFor(() =>
    expect(withdrawalSection().getByRole('button', { name: '退会する' })).toBeEnabled(),
  )
  return { api, signOut: () => (loggedIn = false), ...view }
}

const OWNER_MESSAGE =
  'オーナーのワークスペースがあるため、退会できません。先に、ワークスペースの設定でオーナーを譲渡するか、ワークスペースを削除してください'

function passwordSection() {
  return within(screen.getByRole('region', { name: 'パスワードの変更' }))
}

function withdrawalSection() {
  return within(screen.getByRole('region', { name: '退会' }))
}

async function fillPasswordChange(
  user: Awaited<ReturnType<typeof openAccount>>['user'],
  current = 'correct horse',
  next = 'battery staple',
) {
  const section = passwordSection()
  await user.type(section.getByLabelText('今のパスワード'), current)
  await user.type(section.getByLabelText('新しいパスワード'), next)
  await user.click(section.getByRole('button', { name: 'パスワードを変える' }))
}

describe('S-31 アカウントの設定', () => {
  test('見出しとタブを出し_今の画面のタブに印を付ける', async () => {
    await openAccount()

    await waitFor(() => expect(document.title).toBe('アカウントの設定 | Slack風チャット'))
    const tabs = within(screen.getByRole('navigation', { name: '設定' }))
    expect(tabs.getByRole('link', { name: 'アカウント' })).toHaveAttribute('aria-current', 'page')
    expect(tabs.getByRole('link', { name: 'プロフィール' })).not.toHaveAttribute('aria-current')
    expect(tabs.getByRole('link', { name: 'プロフィール' })).toHaveAttribute(
      'href',
      '/settings/profile',
    )
  })

  test('ログインしていなければ_S-01へ移る', async () => {
    fakeApi().on('GET /api/me', problem(401, 'UNAUTHENTICATED'))
    renderApp('/settings/account')

    expect(await screen.findByRole('heading', { level: 1, name: 'ログイン' })).toBeInTheDocument()
    expect(screen.getByTestId('location')).toHaveTextContent('/login?next=%2Fsettings%2Faccount')
  })
})

describe('S-31 パスワードの変更', () => {
  test('AC-F04-1 変えると_今と新しいパスワードを送り_入力を消して知らせる', async () => {
    const { api, user } = await openAccount()
    api.on('PUT /api/me/password', { status: 204 })

    await fillPasswordChange(user)

    expect(await screen.findByRole('status')).toHaveTextContent(
      'パスワードを変えました。ほかのブラウザはログアウトしました',
    )
    const put = api.calls.find((c) => c.method === 'PUT')
    expect(put?.body).toEqual({ currentPassword: 'correct horse', newPassword: 'battery staple' })
    expect(put?.headers.get('X-XSRF-TOKEN')).toBe('t')
    expect(passwordSection().getByLabelText('今のパスワード')).toHaveValue('')
    expect(passwordSection().getByLabelText('新しいパスワード')).toHaveValue('')
  })

  test('変えたあとに入力し直したら_変えましたの知らせを消す', async () => {
    const { api, user } = await openAccount()
    api.on('PUT /api/me/password', { status: 204 })
    await fillPasswordChange(user)
    await screen.findByRole('status')

    await user.type(passwordSection().getByLabelText('今のパスワード'), 'b')

    expect(screen.queryByRole('status')).toBeNull()
  })

  test('AC-F04-3 今のパスワードが違えば_その欄に理由を出してフォーカスを移し_入力は消さない', async () => {
    const { api, user } = await openAccount()
    api.on('PUT /api/me/password', problem(400, 'WRONG_PASSWORD'))

    await fillPasswordChange(user, 'wrong horse')

    const current = passwordSection().getByLabelText('今のパスワード')
    expect(await passwordSection().findByText('今のパスワードが違います')).toBeInTheDocument()
    expect(current).toHaveAttribute('aria-invalid', 'true')
    expect(current).toHaveAccessibleDescription('今のパスワードが違います')
    expect(current).toHaveFocus()
    expect(current).toHaveValue('wrong horse')
    expect(passwordSection().getByLabelText('新しいパスワード')).toHaveValue('battery staple')
  })

  test('入力が決まりの外なら_項目ごとに理由を出す', async () => {
    const { api, user } = await openAccount()
    api.on(
      'PUT /api/me/password',
      problem(400, 'VALIDATION_ERROR', {
        errors: [
          { field: 'currentPassword', code: 'REQUIRED' },
          { field: 'newPassword', code: 'TOO_SHORT' },
        ],
      }),
    )

    await user.type(passwordSection().getByLabelText('新しいパスワード'), 'short')
    await user.click(passwordSection().getByRole('button', { name: 'パスワードを変える' }))

    expect(await passwordSection().findByText('今のパスワードを入れてください')).toBeInTheDocument()
    expect(
      passwordSection().getByText('新しいパスワードは8文字以上にしてください'),
    ).toBeInTheDocument()
    expect(passwordSection().getByLabelText('今のパスワード')).toHaveFocus()
  })

  test('新しいパスワードだけが決まりの外なら_その欄にフォーカスを移す', async () => {
    const { api, user } = await openAccount()
    api.on(
      'PUT /api/me/password',
      problem(400, 'VALIDATION_ERROR', { errors: [{ field: 'newPassword', code: 'TOO_LONG' }] }),
    )

    await fillPasswordChange(user, 'correct horse', 'x')

    expect(
      await passwordSection().findByText('新しいパスワードは72文字以内にしてください'),
    ).toBeInTheDocument()
    expect(passwordSection().getByLabelText('新しいパスワード')).toHaveFocus()
  })

  test('AC-F05-5 止まっていれば_変更も止まっていることと_あとどのくらいで試せるかを出す', async () => {
    const { api, user } = await openAccount()
    api.on('PUT /api/me/password', LOCKED)

    await fillPasswordChange(user)

    expect(await passwordSection().findByRole('alert')).toHaveTextContent(
      'パスワードを何度も間違えたため、ログインと、パスワードの変更・退会を止めています。あと14分で試せます',
    )
  })

  test('変えたあとにほかのブラウザをログアウトできなければ_変わったことと次にすることを出し_入力を消す', async () => {
    // 入力を残すと、古いパスワードを「今のパスワード」として送り直し、失敗に数えられてしまう
    const { api, user } = await openAccount()
    api.on('PUT /api/me/password', problem(503, 'OTHER_SESSIONS_REMAIN'))

    await fillPasswordChange(user)

    expect(await passwordSection().findByRole('alert')).toHaveTextContent(
      'パスワードは変わりましたが、ほかのブラウザをログアウトできませんでした。しばらくしてから、新しいパスワードを「今のパスワード」に入れて、もう一度変えてください',
    )
    expect(passwordSection().getByLabelText('今のパスワード')).toHaveValue('')
    expect(passwordSection().getByLabelText('新しいパスワード')).toHaveValue('')
    expect(screen.queryByRole('status')).toBeNull()
  })

  test('変える前に失敗したら_入力を残してやり直せる', async () => {
    const { api, user } = await openAccount()
    api.on('PUT /api/me/password', problem(503, 'UNAVAILABLE'))

    await fillPasswordChange(user)

    expect(await passwordSection().findByRole('alert')).toHaveTextContent(
      'しばらくしてからやり直してください',
    )
    expect(passwordSection().getByLabelText('今のパスワード')).toHaveValue('correct horse')
  })

  test('送っている間は_ボタンを押せない', async () => {
    const { api, user } = await openAccount()
    api.on('PUT /api/me/password', () => new Promise(() => {}))

    await fillPasswordChange(user)

    expect(await passwordSection().findByRole('button', { name: '変えています…' })).toBeDisabled()
  })
})

describe('S-31 ログアウト', () => {
  test('AC-F02-3 ログアウトすると_戻り先を付けずにS-01へ移り_ログインが切れた案内は出さない', async () => {
    const { api, user, signOut } = await openAccount()
    api.on('POST /api/auth/logout', () => {
      signOut()
      return { status: 204 }
    })

    await user.click(screen.getByRole('button', { name: 'ログアウト' }))

    expect(await screen.findByRole('heading', { level: 1, name: 'ログイン' })).toBeInTheDocument()
    expect(screen.getByTestId('location')).toHaveTextContent(/^\/login$/)
    expect(screen.queryByText('ログインが切れました。もう一度ログインしてください')).toBeNull()
  })

  test('ログアウトしたあと_S-01からログインの要る画面へ移ると_戻り先を付ける', async () => {
    // 戻り先を付けないのは、ログアウトした直後の1回だけ
    const { api, user, signOut, navigate } = await openAccount()
    api.on('POST /api/auth/logout', () => {
      signOut()
      return { status: 204 }
    })
    await user.click(screen.getByRole('button', { name: 'ログアウト' }))
    await screen.findByRole('heading', { level: 1, name: 'ログイン' })

    await navigate('/settings/profile')

    expect(screen.getByTestId('location')).toHaveTextContent('/login?next=%2Fsettings%2Fprofile')
  })

  test('ログアウトに失敗したら_そのことを出す', async () => {
    const { api, user } = await openAccount()
    api.on('POST /api/auth/logout', problem(503, 'UNAVAILABLE'))

    await user.click(screen.getByRole('button', { name: 'ログアウト' }))

    expect(
      await within(screen.getByRole('region', { name: 'ログアウト' })).findByRole('alert'),
    ).toHaveTextContent('しばらくしてからやり直してください')
  })
})

describe('S-31 退会', () => {
  test('AC-F04-5 残るものと消えるものと_元に戻せないことを示す', async () => {
    await openAccount()

    expect(
      withdrawalSection().getByText(
        '投稿・添付・リアクションは残り、名前は「退会したユーザー」になります。プロフィール（表示名・ステータス・アバター）は消えます。元に戻せません。',
      ),
    ).toBeInTheDocument()
  })

  test('AC-F04-5 退会すると_パスワードを送り_戻り先を付けずにS-01へ移って退会したことを出す', async () => {
    const { api, user, signOut } = await openAccount()
    api.on('POST /api/me/withdrawal', () => {
      signOut()
      return { status: 204 }
    })

    await user.type(withdrawalSection().getByLabelText('今のパスワード'), 'correct horse')
    await user.click(withdrawalSection().getByRole('button', { name: '退会する' }))

    expect(await screen.findByRole('heading', { level: 1, name: 'ログイン' })).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('退会しました')
    expect(screen.getByTestId('location')).toHaveTextContent(/^\/login$/)
    const post = api.calls.find((c) => c.method === 'POST' && c.path === '/api/me/withdrawal')
    expect(post?.body).toEqual({ password: 'correct horse' })
    expect(post?.headers.get('X-XSRF-TOKEN')).toBe('t')
  })

  test('退会しましたの案内は_S-01を離れて戻ったら出さない', async () => {
    const { api, user, signOut } = await openAccount()
    api.on('POST /api/me/withdrawal', () => {
      signOut()
      return { status: 204 }
    })
    await user.type(withdrawalSection().getByLabelText('今のパスワード'), 'correct horse')
    await user.click(withdrawalSection().getByRole('button', { name: '退会する' }))
    await screen.findByText('退会しました。ご利用ありがとうございました')

    await user.click(screen.getByRole('link', { name: '新規登録' }))
    await user.click(await screen.findByRole('link', { name: 'ログイン' }))

    expect(await screen.findByRole('heading', { level: 1, name: 'ログイン' })).toBeInTheDocument()
    expect(screen.queryByText('退会しました。ご利用ありがとうございました')).toBeNull()
  })

  test('AC-F04-3 パスワードが違えば_その欄に理由を出してフォーカスを移す', async () => {
    const { api, user } = await openAccount()
    api.on('POST /api/me/withdrawal', problem(400, 'WRONG_PASSWORD'))

    await user.type(withdrawalSection().getByLabelText('今のパスワード'), 'wrong horse')
    await user.click(withdrawalSection().getByRole('button', { name: '退会する' }))

    expect(await withdrawalSection().findByText('今のパスワードが違います')).toBeInTheDocument()
    expect(withdrawalSection().getByLabelText('今のパスワード')).toHaveFocus()
    expect(screen.getByRole('heading', { level: 1, name: 'アカウントの設定' })).toBeInTheDocument()
  })

  test('パスワードを入れていなければ_その欄に理由を出す', async () => {
    const { api, user } = await openAccount()
    api.on(
      'POST /api/me/withdrawal',
      problem(400, 'VALIDATION_ERROR', { errors: [{ field: 'password', code: 'REQUIRED' }] }),
    )

    await user.click(withdrawalSection().getByRole('button', { name: '退会する' }))

    expect(
      await withdrawalSection().findByText('今のパスワードを入れてください'),
    ).toBeInTheDocument()
    expect(withdrawalSection().getByLabelText('今のパスワード')).toHaveFocus()
  })

  test('AC-F05-5 止まっていれば_退会も止まっていることを出す', async () => {
    const { api, user } = await openAccount()
    api.on('POST /api/me/withdrawal', LOCKED)

    await user.type(withdrawalSection().getByLabelText('今のパスワード'), 'correct horse')
    await user.click(withdrawalSection().getByRole('button', { name: '退会する' }))

    expect(await withdrawalSection().findByRole('alert')).toHaveTextContent(
      'ログインと、パスワードの変更・退会を止めています。あと14分で試せます',
    )
  })

  test('送っている間は_ボタンを押せない', async () => {
    const { api, user } = await openAccount()
    api.on('POST /api/me/withdrawal', () => new Promise(() => {}))

    await user.type(withdrawalSection().getByLabelText('今のパスワード'), 'correct horse')
    await user.click(withdrawalSection().getByRole('button', { name: '退会する' }))

    expect(
      await withdrawalSection().findByRole('button', { name: '退会しています…' }),
    ).toBeDisabled()
  })

  test('AC-F04-4 オーナーのワークスペースがあれば_その一覧とS-26へのリンクを出し_退会のボタンを押せない', async () => {
    fakeApi()
      .on('GET /api/me', { status: 200, body: ME })
      .on('GET /api/me/withdrawal', {
        status: 200,
        body: {
          ownedWorkspaces: [
            { id: 7, name: '開発' },
            { id: 8, name: '営業' },
          ],
          vanishingChannels: [],
        },
      })
    renderApp('/settings/account')

    expect(await screen.findByText(OWNER_MESSAGE)).toBeInTheDocument()
    const section = withdrawalSection()
    expect(section.getByRole('link', { name: '開発' })).toHaveAttribute('href', '/w/7/settings')
    expect(section.getByRole('link', { name: '営業' })).toHaveAttribute('href', '/w/8/settings')
    expect(section.getByRole('button', { name: '退会する' })).toBeDisabled()
  })

  test('AC-F22-4 自分だけが参加しているプライベートがあれば_退会で消えることと名前を示し_退会はできる', async () => {
    fakeApi()
      .on('GET /api/me', { status: 200, body: ME })
      .on('GET /api/me/withdrawal', {
        status: 200,
        body: {
          ownedWorkspaces: [],
          vanishingChannels: [
            { conversationId: 72, name: 'secret', workspaceId: 7, workspaceName: '開発' },
            { conversationId: 81, name: 'memo', workspaceId: 8, workspaceName: '営業' },
          ],
        },
      })
    renderApp('/settings/account')

    expect(
      await screen.findByText(
        '次のプライベートチャンネルは、参加しているのがあなただけなので、退会すると消えます',
      ),
    ).toBeInTheDocument()
    const list = within(withdrawalSection().getByRole('list', { name: '退会で消えるチャンネル' }))
    expect(list.getAllByRole('listitem').map((item) => item.textContent)).toEqual([
      '🔒 secret（開発）',
      '🔒 memo（営業）',
    ])
    expect(withdrawalSection().getByRole('button', { name: '退会する' })).toBeEnabled()
  })

  test('AC-F22-4 消えるチャンネルがなければ_その案内を出さない', async () => {
    await openAccount()

    expect(withdrawalSection().queryByText(/退会すると消えます/)).toBeNull()
    expect(withdrawalSection().queryByRole('list', { name: '退会で消えるチャンネル' })).toBeNull()
  })

  test('AC-F04-4 確かめたあとにオーナーになっていて断られたら_理由を出し_一覧を読み直して押せなくする', async () => {
    const { api, user } = await openAccount()
    api
      .on('POST /api/me/withdrawal', problem(409, 'OWNER_MUST_TRANSFER'))
      .on('GET /api/me/withdrawal', {
        status: 200,
        body: { ownedWorkspaces: [{ id: 7, name: '開発' }], vanishingChannels: [] },
      })

    await user.type(withdrawalSection().getByLabelText('今のパスワード'), 'correct horse')
    await user.click(withdrawalSection().getByRole('button', { name: '退会する' }))

    expect(await withdrawalSection().findByRole('link', { name: '開発' })).toBeInTheDocument()
    expect(withdrawalSection().getByText(OWNER_MESSAGE)).toBeInTheDocument()
    // 理由は一覧と一緒に1度だけ出し、ボタンの上には重ねて出さない
    expect(withdrawalSection().getByRole('alert')).toBeEmptyDOMElement()
    expect(withdrawalSection().getByRole('button', { name: '退会する' })).toBeDisabled()
  })

  test('AC-F04-4 断られたあとの確認の読み直しに失敗しても_退会のボタンを押せない', async () => {
    const { api, user } = await openAccount()
    api
      .on('POST /api/me/withdrawal', problem(409, 'OWNER_MUST_TRANSFER'))
      .on('GET /api/me/withdrawal', problem(503, 'UNAVAILABLE'))

    await user.type(withdrawalSection().getByLabelText('今のパスワード'), 'correct horse')
    await user.click(withdrawalSection().getByRole('button', { name: '退会する' }))

    expect(
      await withdrawalSection().findByRole('button', { name: 'もう一度試す' }),
    ).toBeInTheDocument()
    expect(withdrawalSection().getByRole('button', { name: '退会する' })).toBeDisabled()
    // 一覧を出せないので、断られた理由をボタンの上に出す
    expect(withdrawalSection().getByRole('alert')).toHaveTextContent(
      'オーナーのワークスペースがあるため、退会できませんでした',
    )
  })

  test('退会の前の確認を読めなければ_理由ともう一度試すを出し_それまで退会のボタンを押せない', async () => {
    let fail = true
    fakeApi()
      .on('GET /api/me', { status: 200, body: ME })
      .on('GET /api/me/withdrawal', () =>
        fail
          ? problem(503, 'UNAVAILABLE')
          : { status: 200, body: { ownedWorkspaces: [], vanishingChannels: [] } },
      )
    const { user } = renderApp('/settings/account')
    await screen.findByRole('heading', { level: 1, name: 'アカウントの設定' })

    expect(
      await withdrawalSection().findByText('しばらくしてからやり直してください'),
    ).toBeInTheDocument()
    expect(withdrawalSection().getByRole('button', { name: '退会する' })).toBeDisabled()
    fail = false
    await user.click(withdrawalSection().getByRole('button', { name: 'もう一度試す' }))

    await waitFor(() =>
      expect(withdrawalSection().getByRole('button', { name: '退会する' })).toBeEnabled(),
    )
  })
})
