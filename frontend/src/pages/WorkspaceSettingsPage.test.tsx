import { screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { clearCookies, fakeApi, problem, type FakeResponse } from '../test/fakeApi'
import { renderApp } from '../test/renderApp'

const ALICE = { id: 1, username: 'alice', displayName: 'アリス', statusText: '', avatarUrl: null }

const DEV = { id: 7, name: '開発', role: 'owner', generalChannelId: 70 }
const SALES = { id: 8, name: '営業', role: 'member', generalChannelId: 80 }

const INVITE = { token: 'tok-1', expiresAt: '2026-12-31T01:00:00Z' }
const NEW_INVITE = { token: 'tok-2', expiresAt: '2027-01-01T03:05:00Z' }

const OWNER_ROW = { ...ALICE, role: 'owner' }
const BOB_ROW = {
  id: 2,
  username: 'bob',
  displayName: 'ボブ',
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

/** ログインしている人と、その人の一覧。オーナーの区切りが読むもの（リンク・メンバー）も決めておく */
function signedIn(
  workspaces: unknown[] | (() => FakeResponse),
  {
    invite = { status: 200, body: INVITE } as FakeResponse | (() => FakeResponse),
    members = [OWNER_ROW, BOB_ROW] as unknown[],
  } = {},
) {
  return fakeApi()
    .on('GET /api/me', { status: 200, body: ALICE })
    .on(
      'GET /api/workspaces',
      typeof workspaces === 'function' ? workspaces : { status: 200, body: workspaces },
    )
    .on('GET /api/workspaces/7/invite', invite)
    .on('GET /api/workspaces/7/members', { status: 200, body: members })
}

async function openSettings(path = '/w/7/settings') {
  const view = renderApp(path)
  await screen.findByRole('heading', { level: 1, name: 'ワークスペースの設定' })
  return view
}

function section(name: string) {
  return within(screen.getByRole('region', { name }))
}

/** D-05。開いていることを確かめてから返す */
function confirmDialog(name: string) {
  return within(screen.getByRole('dialog', { name }))
}

describe('S-26 を開く', () => {
  test('ワークスペースの切替に_設定へのリンクがある', async () => {
    signedIn([DEV])
    const { user } = renderApp('/w/7/c/70')
    await screen.findByRole('heading', { level: 1, name: '# general' })

    await user.click(screen.getByRole('button', { name: /ワークスペースの切替/ }))
    await user.click(screen.getByRole('link', { name: 'ワークスペースの設定' }))

    expect(
      await screen.findByRole('heading', { level: 1, name: 'ワークスペースの設定' }),
    ).toBeInTheDocument()
    expect(screen.getByTestId('location')).toHaveTextContent('/w/7/settings')
    await waitFor(() =>
      expect(document.title).toBe('ワークスペースの設定 | 開発 | Slack風チャット'),
    )
  })

  test('AC-F04-4 S-31の退会の前の確認のリンクから_S-26が開く', async () => {
    signedIn([DEV]).on('GET /api/me/withdrawal', {
      status: 200,
      body: { ownedWorkspaces: [{ id: 7, name: '開発' }], vanishingChannels: [] },
    })
    const { user } = renderApp('/settings/account')

    await user.click(await screen.findByRole('link', { name: '開発' }))

    expect(
      await screen.findByRole('heading', { level: 1, name: 'ワークスペースの設定' }),
    ).toBeInTheDocument()
  })

  test('参加していないワークスペースの設定は_S-90', async () => {
    signedIn([SALES])
    renderApp('/w/7/settings')

    expect(
      await screen.findByRole('heading', { level: 1, name: '見つかりません' }),
    ).toBeInTheDocument()
  })
})

describe('名前', () => {
  test('AC-F16-1 オーナーは名前を変えられ_保存すると切替の名前も変わり_保存しましたを出す', async () => {
    const api = signedIn([DEV]).on('PATCH /api/workspaces/7', {
      status: 200,
      body: { ...DEV, name: '開発部' },
    })
    const { user } = await openSettings()
    const name = section('名前')

    await user.clear(name.getByLabelText('名前'))
    await user.type(name.getByLabelText('名前'), '開発部')
    await user.click(name.getByRole('button', { name: '保存' }))

    expect(await name.findByRole('status')).toHaveTextContent('保存しました')
    expect(api.calls.find((c) => c.method === 'PATCH')?.body).toEqual({ name: '開発部' })
    expect(screen.getByRole('button', { name: /ワークスペースの切替/ })).toHaveTextContent('開発部')
    await waitFor(() =>
      expect(document.title).toBe('ワークスペースの設定 | 開発部 | Slack風チャット'),
    )
  })

  test('名前が決まりの外なら_欄に理由を出し_入力を残す', async () => {
    signedIn([DEV]).on(
      'PATCH /api/workspaces/7',
      problem(400, 'VALIDATION_ERROR', { errors: [{ field: 'name', code: 'TOO_LONG' }] }),
    )
    const { user } = await openSettings()
    const name = section('名前')

    await user.type(name.getByLabelText('名前'), 'あ')
    await user.click(name.getByRole('button', { name: '保存' }))

    const input = name.getByLabelText('名前')
    await waitFor(() =>
      expect(input).toHaveAccessibleDescription(
        expect.stringContaining('名前は50文字以内にしてください'),
      ),
    )
    expect(input).toHaveValue('開発あ')
  })

  test('AC-F16-6 オーナーでなくなっていて断られたら_理由を出し_一覧を読み直してメンバーの画面にする', async () => {
    let role = 'owner'
    signedIn(() => ({ status: 200, body: [{ ...DEV, role }] })).on(
      'PATCH /api/workspaces/7',
      () => {
        role = 'member'
        return problem(403, 'FORBIDDEN')
      },
    )
    const { user } = await openSettings()

    await user.click(section('名前').getByRole('button', { name: '保存' }))

    expect(await screen.findByRole('button', { name: '退出する' })).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent(
      'オーナーではなくなったため、できませんでした',
    )
    expect(screen.queryByRole('region', { name: '招待リンク' })).toBeNull()
  })
})

describe('メンバーの画面', () => {
  test('AC-F16-6 AC-F11-1 メンバーには名前を見せるだけで_招待リンク・譲渡・削除を出さない', async () => {
    const api = signedIn([{ ...DEV, role: 'member' }])
    await openSettings()

    expect(section('名前').getByText('開発')).toBeInTheDocument()
    expect(section('名前').queryByRole('textbox')).toBeNull()
    for (const name of ['招待リンク', 'オーナーの譲渡', '削除']) {
      expect(screen.queryByRole('region', { name })).toBeNull()
    }
    expect(section('退出').getByRole('button', { name: '退出する' })).toBeInTheDocument()
    // メンバーは、リンクを読みにも行かない
    expect(api.calls.some((c) => c.path.endsWith('/invite'))).toBe(false)
  })
})

describe('招待リンク', () => {
  test('AC-F11-1 リンクがあれば_URLと期限を出し_コピーできる', async () => {
    signedIn([DEV])
    const { user } = await openSettings()
    const invite = section('招待リンク')

    const link = await invite.findByLabelText('招待リンク')
    expect(link).toHaveValue(`${window.location.origin}/invite/tok-1`)
    expect(invite.getByText('期限：12月31日 10:00 まで')).toBeInTheDocument()

    await user.click(invite.getByRole('button', { name: 'コピー' }))

    expect(await invite.findByRole('status')).toHaveTextContent('コピーしました')
    expect(await navigator.clipboard.readText()).toBe(`${window.location.origin}/invite/tok-1`)
  })

  test('コピーできなければ_自分で選んでコピーするよう案内する', async () => {
    signedIn([DEV])
    const { user } = await openSettings()
    const invite = section('招待リンク')
    await invite.findByLabelText('招待リンク')
    vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('denied'))

    await user.click(invite.getByRole('button', { name: 'コピー' }))

    expect(await invite.findByRole('status')).toHaveTextContent(
      'コピーできませんでした。リンクを選んでコピーしてください',
    )
  })

  test('AC-F11-1 リンクがなければ_発行するを押すと_確かめずに発行してリンクと期限を出す', async () => {
    const api = signedIn([DEV], { invite: { status: 204 } }).on('POST /api/workspaces/7/invite', {
      status: 200,
      body: NEW_INVITE,
    })
    const { user } = await openSettings()
    const invite = section('招待リンク')

    expect(await invite.findByText('招待リンクはありません')).toBeInTheDocument()
    await user.click(invite.getByRole('button', { name: '発行する' }))

    expect(await invite.findByLabelText('招待リンク')).toHaveValue(
      `${window.location.origin}/invite/tok-2`,
    )
    expect(invite.getByText('期限：1月1日 12:05 まで')).toBeInTheDocument()
    expect(api.calls.filter((c) => c.method === 'POST')).toHaveLength(1)
  })

  test('AC-F11-3 発行し直すは_前のリンクが使えなくなることを示し_確かめてから発行し直す', async () => {
    const api = signedIn([DEV]).on('POST /api/workspaces/7/invite', {
      status: 200,
      body: NEW_INVITE,
    })
    const { user } = await openSettings()
    const invite = section('招待リンク')
    await invite.findByLabelText('招待リンク')

    await user.click(invite.getByRole('button', { name: '発行し直す' }))
    const dialog = confirmDialog('招待リンクを発行し直す')
    expect(dialog.getByText('前のリンクは使えなくなります。')).toBeInTheDocument()
    expect(api.calls.some((c) => c.method === 'POST')).toBe(false)
    await user.click(dialog.getByRole('button', { name: '発行し直す' }))

    expect(await invite.findByDisplayValue(`${window.location.origin}/invite/tok-2`)).toBeVisible()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(api.calls.filter((c) => c.method === 'POST')).toHaveLength(1)
  })

  test('AC-F11-3 無効にすると_確かめたあとリンクが消え_発行するが出る', async () => {
    const api = signedIn([DEV]).on('DELETE /api/workspaces/7/invite', { status: 204 })
    const { user } = await openSettings()
    const invite = section('招待リンク')
    await invite.findByLabelText('招待リンク')

    await user.click(invite.getByRole('button', { name: '無効にする' }))
    await user.click(
      confirmDialog('招待リンクを無効にする').getByRole('button', { name: '無効にする' }),
    )

    expect(await invite.findByText('招待リンクはありません')).toBeInTheDocument()
    expect(invite.getByRole('button', { name: '発行する' })).toBeInTheDocument()
    expect(api.calls.some((c) => c.method === 'DELETE')).toBe(true)
  })

  test('リンクを読めなければ_理由ともう一度試すを出し_試すと読み直す', async () => {
    let fail = true
    signedIn([DEV], {
      invite: () => (fail ? problem(503, 'UNAVAILABLE') : { status: 200, body: INVITE }),
    })
    const { user } = await openSettings()
    const invite = section('招待リンク')

    expect(await invite.findByRole('alert')).toHaveTextContent('しばらくしてからやり直してください')
    fail = false
    await user.click(invite.getByRole('button', { name: 'もう一度試す' }))

    expect(await invite.findByLabelText('招待リンク')).toBeInTheDocument()
  })
})

describe('D-05 確認', () => {
  test('やめると_何もせずに閉じる', async () => {
    const api = signedIn([DEV])
    const { user } = await openSettings()
    const invite = section('招待リンク')
    await invite.findByLabelText('招待リンク')

    await user.click(invite.getByRole('button', { name: '無効にする' }))
    await user.click(
      confirmDialog('招待リンクを無効にする').getByRole('button', { name: 'やめる' }),
    )

    expect(screen.queryByRole('dialog')).toBeNull()
    expect(api.calls.some((c) => c.method === 'DELETE')).toBe(false)
    expect(invite.getByRole('button', { name: '無効にする' })).toHaveFocus()
  })

  test('失敗したら_確認の中に理由を出し_もう一度押せる', async () => {
    let fail = true
    signedIn([DEV]).on('DELETE /api/workspaces/7/invite', () =>
      fail ? problem(503, 'UNAVAILABLE') : { status: 204 },
    )
    const { user } = await openSettings()
    const invite = section('招待リンク')
    await invite.findByLabelText('招待リンク')

    await user.click(invite.getByRole('button', { name: '無効にする' }))
    const dialog = confirmDialog('招待リンクを無効にする')
    await user.click(dialog.getByRole('button', { name: '無効にする' }))

    expect(await dialog.findByRole('alert')).toHaveTextContent('しばらくしてからやり直してください')
    fail = false
    await user.click(dialog.getByRole('button', { name: '無効にする' }))

    expect(await invite.findByText('招待リンクはありません')).toBeInTheDocument()
  })

  test('送っている途中は_ボタンを押せない', async () => {
    signedIn([DEV]).on('DELETE /api/workspaces/7/invite', () => new Promise<never>(() => {}))
    const { user } = await openSettings()
    const invite = section('招待リンク')
    await invite.findByLabelText('招待リンク')

    await user.click(invite.getByRole('button', { name: '無効にする' }))
    const dialog = confirmDialog('招待リンクを無効にする')
    await user.click(dialog.getByRole('button', { name: '無効にする' }))

    expect(dialog.getByRole('button', { name: '無効にしています…' })).toBeDisabled()
  })
})

describe('オーナーの譲渡', () => {
  test('AC-F16-3 相手を選び_自分がメンバーになることを確かめると譲渡し_メンバーの画面に変わる', async () => {
    let role = 'owner'
    const api = signedIn(() => ({ status: 200, body: [{ ...DEV, role }] })).on(
      'PUT /api/workspaces/7/owner',
      () => {
        role = 'member'
        return { status: 204 }
      },
    )
    const { user } = await openSettings()
    const transfer = section('オーナーの譲渡')

    // 自分は選べない
    const select = await transfer.findByLabelText('新しいオーナー')
    expect(within(select).queryByRole('option', { name: /アリス/ })).toBeNull()
    await user.selectOptions(select, 'ボブ（@bob）')
    await user.click(transfer.getByRole('button', { name: '譲渡する' }))
    const dialog = confirmDialog('オーナーを譲渡する')
    expect(
      dialog.getByText(
        'ボブ さんがオーナーになり、自分はメンバーになります。戻すには、相手からの譲渡が要ります。',
      ),
    ).toBeInTheDocument()
    await user.click(dialog.getByRole('button', { name: '譲渡する' }))

    expect(await screen.findByRole('button', { name: '退出する' })).toBeInTheDocument()
    expect(api.calls.find((c) => c.method === 'PUT')?.body).toEqual({ userId: 2 })
    expect(screen.queryByRole('region', { name: 'オーナーの譲渡' })).toBeNull()
    expect(screen.getByRole('heading', { level: 1, name: 'ワークスペースの設定' })).toHaveFocus()
  })

  test('AC-F16-3 譲渡のあとに一覧を読み直せなくても_メンバーの画面に変わる', async () => {
    let transferred = false
    signedIn(() => (transferred ? problem(503, 'UNAVAILABLE') : { status: 200, body: [DEV] })).on(
      'PUT /api/workspaces/7/owner',
      () => {
        transferred = true
        return { status: 204 }
      },
    )
    const { user } = await openSettings()
    const transfer = section('オーナーの譲渡')

    await user.selectOptions(await transfer.findByLabelText('新しいオーナー'), 'ボブ（@bob）')
    await user.click(transfer.getByRole('button', { name: '譲渡する' }))
    await user.click(confirmDialog('オーナーを譲渡する').getByRole('button', { name: '譲渡する' }))

    expect(await screen.findByRole('button', { name: '退出する' })).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'オーナーの譲渡' })).toBeNull()
  })

  test('相手を選ばずに譲渡するを押すと_欄に理由を出す', async () => {
    signedIn([DEV])
    const { user } = await openSettings()
    const transfer = section('オーナーの譲渡')
    await transfer.findByLabelText('新しいオーナー')

    await user.click(transfer.getByRole('button', { name: '譲渡する' }))

    expect(transfer.getByLabelText('新しいオーナー')).toHaveAccessibleDescription(
      expect.stringContaining('相手を選んでください'),
    )
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  test('ほかのメンバーがいなければ_招待してから譲渡できることを示す', async () => {
    signedIn([DEV], { members: [OWNER_ROW] })
    await openSettings()

    expect(
      await section('オーナーの譲渡').findByText(
        'ほかのメンバーがいません。招待してから譲渡できます',
      ),
    ).toBeInTheDocument()
  })

  test('相手がもうメンバーでなければ_理由を出し_メンバーを読み直す', async () => {
    let members = [OWNER_ROW, BOB_ROW]
    const api = fakeApi()
      .on('GET /api/me', { status: 200, body: ALICE })
      .on('GET /api/workspaces', { status: 200, body: [DEV] })
      .on('GET /api/workspaces/7/invite', { status: 200, body: INVITE })
      .on('GET /api/workspaces/7/members', () => ({ status: 200, body: members }))
      .on('PUT /api/workspaces/7/owner', () => {
        members = [OWNER_ROW]
        return problem(404, 'NOT_FOUND')
      })
    const { user } = await openSettings()
    const transfer = section('オーナーの譲渡')

    await user.selectOptions(await transfer.findByLabelText('新しいオーナー'), 'ボブ（@bob）')
    await user.click(transfer.getByRole('button', { name: '譲渡する' }))
    await user.click(confirmDialog('オーナーを譲渡する').getByRole('button', { name: '譲渡する' }))

    expect(await transfer.findByRole('alert')).toHaveTextContent(
      'その人はもうメンバーではありません',
    )
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(
      await transfer.findByText('ほかのメンバーがいません。招待してから譲渡できます'),
    ).toBeInTheDocument()
    expect(api.calls.filter((c) => c.path === '/api/workspaces/7/members')).toHaveLength(2)
  })
})

describe('退出', () => {
  test('AC-F16-4 オーナーには_退出の代わりに先に譲渡するか削除するよう示す', async () => {
    signedIn([DEV])
    await openSettings()
    const leave = section('退出')

    expect(
      leave.getByText('オーナーは退出できません。先に譲渡するか、ワークスペースを削除してください'),
    ).toBeInTheDocument()
    expect(leave.queryByRole('button')).toBeNull()
  })

  test('AC-F16-4 メンバーは確かめたあと退出でき_一覧から消えてほかのワークスペースへ移る', async () => {
    let joined = [{ ...DEV, role: 'member' }, SALES]
    const api = signedIn(() => ({ status: 200, body: joined })).on(
      'DELETE /api/workspaces/7/members/me',
      () => {
        joined = [SALES]
        return { status: 204 }
      },
    )
    const { user } = await openSettings()

    await user.click(section('退出').getByRole('button', { name: '退出する' }))
    const dialog = confirmDialog('ワークスペースから退出する')
    expect(
      dialog.getByText(
        '開発 のチャンネルと投稿が見られなくなります。戻るには、招待リンクが要ります。',
      ),
    ).toBeInTheDocument()
    await user.click(dialog.getByRole('button', { name: '退出する' }))

    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/w/8/c/80'))
    expect(api.calls.some((c) => c.method === 'DELETE')).toBe(true)
    await user.click(screen.getByRole('button', { name: /ワークスペースの切替/ }))
    expect(
      within(screen.getByRole('list', { name: 'ワークスペース' })).queryByRole('link', {
        name: '開発',
      }),
    ).toBeNull()
  })

  test('退出の前にオーナーになっていて断られたら_理由を出し_一覧を読み直す', async () => {
    let role = 'member'
    signedIn(() => ({ status: 200, body: [{ ...DEV, role }] })).on(
      'DELETE /api/workspaces/7/members/me',
      () => {
        role = 'owner'
        return problem(409, 'OWNER_MUST_TRANSFER')
      },
    )
    const { user } = await openSettings()

    await user.click(section('退出').getByRole('button', { name: '退出する' }))
    await user.click(
      confirmDialog('ワークスペースから退出する').getByRole('button', { name: '退出する' }),
    )

    expect(
      await screen.findByText(
        'オーナーは退出できません。先に譲渡するか、ワークスペースを削除してください',
      ),
    ).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent(
      'オーナーになっているため、退出できませんでした',
    )
  })
})

describe('削除', () => {
  test('AC-F16-2 元に戻せないことを示し_名前を正しく入れると削除して_ほかのワークスペースへ移る', async () => {
    // 本物のサーバーと同じく、削除のあとは一覧に出さない（トップで読み直したときに、消したワークスペースへ戻らないように）
    let joined = [DEV, SALES]
    const api = signedIn(() => ({ status: 200, body: joined })).on(
      'POST /api/workspaces/7/deletion',
      () => {
        joined = [SALES]
        return { status: 204 }
      },
    )
    const { user } = await openSettings()
    const remove = section('削除')

    expect(
      remove.getByText(
        'チャンネル・投稿・添付がすべて消え、元に戻せません。確かめのため、ワークスペースの名前を入れてください',
      ),
    ).toBeInTheDocument()
    await user.type(remove.getByLabelText('ワークスペースの名前'), '開発')
    await user.click(remove.getByRole('button', { name: '削除する' }))

    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/w/8/c/80'))
    expect(api.calls.find((c) => c.method === 'POST')?.body).toEqual({ name: '開発' })
  })

  test.each([
    ['MISMATCH', '名前が違います'],
    ['REQUIRED', '名前を入れてください'],
  ])('AC-F16-2 名前が合わない（%s）なら_欄に理由を出し_削除しない', async (code, message) => {
    signedIn([DEV]).on(
      'POST /api/workspaces/7/deletion',
      problem(400, 'VALIDATION_ERROR', { errors: [{ field: 'name', code }] }),
    )
    const { user } = await openSettings()
    const remove = section('削除')

    await user.type(remove.getByLabelText('ワークスペースの名前'), '開')
    await user.click(remove.getByRole('button', { name: '削除する' }))

    const input = remove.getByLabelText('ワークスペースの名前')
    await waitFor(() => expect(input).toHaveAccessibleDescription(expect.stringContaining(message)))
    expect(input).toHaveValue('開')
    expect(screen.getByTestId('location')).toHaveTextContent('/w/7/settings')
  })
})
