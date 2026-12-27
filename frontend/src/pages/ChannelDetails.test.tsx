import { screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { clearCookies, fakeApi, problem, type FakeResponse } from '../test/fakeApi'
import { renderApp } from '../test/renderApp'

const ALICE = { id: 1, username: 'alice', displayName: 'アリス', statusText: '', avatarUrl: null }

const DEV = { id: 7, name: '開発', role: 'owner', generalChannelId: 70 }
const DEV_AS_MEMBER = { ...DEV, role: 'member' }

interface FakeChannel {
  conversationId: number
  name: string
  description: string
  isPrivate: boolean
  isGeneral: boolean
  memberCount: number
  joined: boolean
}

const GENERAL: FakeChannel = {
  conversationId: 70,
  name: 'general',
  description: '全員の連絡',
  isPrivate: false,
  isGeneral: true,
  memberCount: 3,
  joined: true,
}
const DESIGN: FakeChannel = {
  conversationId: 71,
  name: 'design',
  description: '見た目の相談',
  isPrivate: false,
  isGeneral: false,
  memberCount: 2,
  joined: true,
}
const SECRET: FakeChannel = {
  conversationId: 72,
  name: 'secret',
  description: '',
  isPrivate: true,
  isGeneral: false,
  memberCount: 1,
  joined: true,
}
const RANDOM: FakeChannel = {
  conversationId: 73,
  name: 'random',
  description: 'なんでも',
  isPrivate: false,
  isGeneral: false,
  memberCount: 5,
  joined: false,
}

beforeEach(() => {
  clearCookies()
  localStorage.clear()
  document.cookie = 'XSRF-TOKEN=t; path=/'
})

afterEach(() => {
  vi.unstubAllGlobals()
})

/**
 * チャンネルの状態を持つ偽のサーバー。編集・切替・退出・削除で、一覧とサイドバーの中身が変わる。
 * 操作の応答を変えたいテストは、あとから `api.on` で上書きする
 */
function signedIn(workspace: unknown = DEV, initial = [GENERAL, DESIGN, SECRET, RANDOM]) {
  let channels = initial.map((c) => ({ ...c }))
  const find = (id: string) => channels.find((c) => String(c.conversationId) === id)
  const idOf = (path: string) => path.split('/')[3]
  const api = fakeApi()
    .on('GET /api/me', { status: 200, body: ALICE })
    .on('GET /api/workspaces', { status: 200, body: [workspace] })
    .on('GET /api/workspaces/7/channels', () => ({ status: 200, body: channels }))
    .on('GET /api/workspaces/7/sidebar', () => ({
      status: 200,
      body: {
        dms: [],
        users: {},
        channels: channels
          .filter((c) => c.joined)
          .map((c) => ({
            conversationId: c.conversationId,
            name: c.name,
            isPrivate: c.isPrivate,
            isGeneral: c.isGeneral,
            isMuted: false,
            lastSeq: 0,
          })),
      },
    }))
  for (const id of [70, 71, 72, 73]) {
    api
      .on(`PATCH /api/channels/${id}`, (call): FakeResponse => {
        const channel = find(idOf(call.path))
        Object.assign(channel ?? {}, call.body)
        return { status: 200, body: channel }
      })
      .on(`PUT /api/channels/${id}/visibility`, (call): FakeResponse => {
        Object.assign(find(idOf(call.path)) ?? {}, call.body)
        return { status: 204 }
      })
      .on(`DELETE /api/channels/${id}/members/me`, (call): FakeResponse => {
        const channel = find(idOf(call.path))
        if (channel?.isPrivate && channel.memberCount === 1) {
          channels = channels.filter((c) => c !== channel)
        } else if (channel) {
          channel.joined = false
          channel.memberCount -= 1
        }
        return { status: 204 }
      })
      .on(`DELETE /api/channels/${id}`, (call): FakeResponse => {
        channels = channels.filter((c) => String(c.conversationId) !== idOf(call.path))
        return { status: 204 }
      })
  }
  return api
}

async function sidebarChannels() {
  const list = await screen.findByRole('list', { name: 'チャンネル' })
  await waitFor(() => expect(within(list).getAllByRole('listitem').length).toBeGreaterThan(1))
  return within(list)
    .getAllByRole('link')
    .map((link) => link.textContent)
}

/** S-20 でチャンネルを開き、見出しの名前から D-03 を開く */
async function openDetails(path: string, label: string) {
  const view = renderApp(path)
  const heading = await screen.findByRole('heading', { level: 1, name: label })
  await view.user.click(within(heading).getByRole('button', { name: label }))
  const dialog = within(screen.getByRole('dialog', { name: 'チャンネルの詳細' }))
  return { dialog, ...view }
}

function confirmDialog(title: string) {
  return within(screen.getByRole('dialog', { name: title }))
}

describe('D-03 チャンネルの詳細：開き方と概要', () => {
  test('S-20の見出しの名前を押すと開き_名前と説明を出し_閉じると名前のボタンへフォーカスが戻る', async () => {
    signedIn()
    const { dialog, user } = await openDetails('/w/7/c/71', '# design')

    expect(dialog.getByRole('heading', { name: '概要' })).toBeInTheDocument()
    expect(dialog.getByText('# design')).toBeInTheDocument()
    expect(dialog.getByText('見た目の相談')).toBeInTheDocument()
    await user.click(dialog.getByRole('button', { name: '閉じる' }))

    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.getByRole('button', { name: '# design' })).toHaveFocus()
  })

  test('説明がなければ_そのことを出す', async () => {
    signedIn()
    const { dialog } = await openDetails('/w/7/c/72', '🔒 secret')

    expect(dialog.getByText('説明はありません')).toBeInTheDocument()
  })

  test('AC-F25-1 オーナーは名前と説明を編集でき_見出しとサイドバーにも出て_編集のボタンへフォーカスが戻る', async () => {
    const api = signedIn()
    const { dialog, user } = await openDetails('/w/7/c/71', '# design')

    await user.click(dialog.getByRole('button', { name: '編集' }))
    const name = dialog.getByLabelText('名前')
    expect(name).toHaveValue('design')
    expect(dialog.getByLabelText('説明')).toHaveValue('見た目の相談')
    await user.clear(name)
    await user.type(name, 'UI')
    await user.clear(dialog.getByLabelText('説明'))
    await user.type(dialog.getByLabelText('説明'), '画面の相談')
    await user.click(dialog.getByRole('button', { name: '保存' }))

    expect(await dialog.findByText('画面の相談')).toBeInTheDocument()
    expect(api.calls.find((c) => c.method === 'PATCH')?.body).toEqual({
      name: 'UI',
      description: '画面の相談',
    })
    expect(dialog.queryByLabelText('名前')).toBeNull()
    expect(dialog.getByRole('button', { name: '編集' })).toHaveFocus()
    await user.click(dialog.getByRole('button', { name: '閉じる' }))
    // サーバーは小文字にそろえる（偽のサーバーは、送られた値をそのまま返す）
    expect(await screen.findByRole('heading', { level: 1, name: '# UI' })).toBeInTheDocument()
    expect(await sidebarChannels()).toContain('# UI')
  })

  test.each([
    [
      '名前が空',
      problem(400, 'VALIDATION_ERROR', { errors: [{ field: 'name', code: 'REQUIRED' }] }),
      '名前',
      '名前を入れてください',
    ],
    [
      '使われている名前',
      problem(409, 'CHANNEL_NAME_TAKEN'),
      '名前',
      'その名前のチャンネルはもうあります',
    ],
    [
      '説明が長すぎる',
      problem(400, 'VALIDATION_ERROR', {
        errors: [{ field: 'description', code: 'TOO_LONG' }],
      }),
      '説明',
      '説明は250文字以内にしてください',
    ],
  ])('AC-F25-2 %sなら_欄の下に理由を出し_入力を残す', async (_, response, field, message) => {
    const api = signedIn()
    api.on('PATCH /api/channels/71', response)
    const { dialog, user } = await openDetails('/w/7/c/71', '# design')
    await user.click(dialog.getByRole('button', { name: '編集' }))
    await user.type(dialog.getByLabelText('名前'), 'x')

    await user.click(dialog.getByRole('button', { name: '保存' }))

    expect(await dialog.findByText(message)).toBeInTheDocument()
    expect(dialog.getByLabelText(field)).toHaveAccessibleDescription(
      expect.stringContaining(message),
    )
    expect(dialog.getByLabelText('名前')).toHaveValue('designx')
  })

  test('編集をやめると_元の名前と説明に戻る', async () => {
    signedIn()
    const { dialog, user } = await openDetails('/w/7/c/71', '# design')
    await user.click(dialog.getByRole('button', { name: '編集' }))
    await user.type(dialog.getByLabelText('名前'), 'x')

    await user.click(dialog.getByRole('button', { name: 'やめる' }))

    expect(dialog.queryByLabelText('名前')).toBeNull()
    expect(dialog.getByText('# design')).toBeInTheDocument()
    expect(dialog.getByRole('button', { name: '編集' })).toHaveFocus()
  })

  test('AC-F25-2 AC-F24-3 AC-F21-3 メンバーには_編集・公開の切替・削除を出さず_退出だけを出す', async () => {
    signedIn(DEV_AS_MEMBER)
    const { dialog } = await openDetails('/w/7/c/71', '# design')

    expect(dialog.queryByRole('button', { name: '編集' })).toBeNull()
    expect(dialog.queryByRole('button', { name: /にする$/ })).toBeNull()
    expect(dialog.queryByRole('button', { name: 'チャンネルを削除する' })).toBeNull()
    expect(dialog.getByRole('button', { name: 'チャンネルから退出する' })).toBeInTheDocument()
  })

  test('AC-F26-2 #generalでは_説明だけを編集でき_退出・公開の切替・削除を出さない', async () => {
    const api = signedIn()
    const { dialog, user } = await openDetails('/w/7/c/70', '# general')

    expect(dialog.queryByRole('button', { name: 'チャンネルから退出する' })).toBeNull()
    expect(dialog.queryByRole('button', { name: /にする$/ })).toBeNull()
    expect(dialog.queryByRole('button', { name: 'チャンネルを削除する' })).toBeNull()
    await user.click(dialog.getByRole('button', { name: '編集' }))
    expect(dialog.queryByLabelText('名前')).toBeNull()
    await user.type(dialog.getByLabelText('説明'), '。')
    await user.click(dialog.getByRole('button', { name: '保存' }))

    expect(await dialog.findByText('全員の連絡。')).toBeInTheDocument()
    expect(api.calls.find((c) => c.method === 'PATCH')?.body).toEqual({
      description: '全員の連絡。',
    })
  })
})

describe('D-03 チャンネルの詳細：設定', () => {
  test('AC-F22-3 退出は確認のあとに行い_#generalへ移って_サイドバーから消える', async () => {
    const api = signedIn(DEV_AS_MEMBER)
    const { dialog, user } = await openDetails('/w/7/c/71', '# design')

    await user.click(dialog.getByRole('button', { name: 'チャンネルから退出する' }))
    const confirm = confirmDialog('チャンネルから退出する')
    expect(confirm.getByText('パブリックなので、また参加できます。')).toBeInTheDocument()
    expect(confirm.getByRole('button', { name: 'やめる' })).toHaveFocus()
    await user.click(confirm.getByRole('button', { name: '退出する' }))

    await waitFor(() =>
      expect(screen.getByRole('heading', { level: 1, name: '# general' })).toHaveFocus(),
    )
    expect(screen.getByTestId('location')).toHaveTextContent('/w/7/c/70')
    expect(
      api.calls.some((c) => c.method === 'DELETE' && c.path === '/api/channels/71/members/me'),
    ).toBe(true)
    await waitFor(async () => expect(await sidebarChannels()).not.toContain('# design'))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  test('プライベートから退出するときは_招待されないと戻れないことを示す', async () => {
    signedIn(DEV, [GENERAL, { ...SECRET, memberCount: 2 }])
    const { dialog, user } = await openDetails('/w/7/c/72', '🔒 secret')

    await user.click(dialog.getByRole('button', { name: 'チャンネルから退出する' }))

    expect(
      confirmDialog('チャンネルから退出する').getByText(
        'プライベートなので、招待されないと戻れません。',
      ),
    ).toBeInTheDocument()
  })

  test('AC-F22-4 プライベートの最後の1人なら_退出するとチャンネルが削除されることを警告する', async () => {
    signedIn()
    const { dialog, user } = await openDetails('/w/7/c/72', '🔒 secret')

    await user.click(dialog.getByRole('button', { name: 'チャンネルから退出する' }))
    const confirm = confirmDialog('チャンネルから退出する')
    expect(
      confirm.getByText(
        '参加しているのがあなただけなので、退出するとチャンネルが削除されます。投稿も消え、元に戻せません。',
      ),
    ).toBeInTheDocument()
    await user.click(confirm.getByRole('button', { name: '退出して削除する' }))

    expect(await screen.findByRole('heading', { level: 1, name: '# general' })).toBeInTheDocument()
    await waitFor(async () => expect(await sidebarChannels()).not.toContain('🔒 secret'))
  })

  test('退出の確認でやめると_D-03に戻り_退出のボタンへフォーカスが戻る', async () => {
    const api = signedIn()
    const { dialog, user } = await openDetails('/w/7/c/71', '# design')
    await user.click(dialog.getByRole('button', { name: 'チャンネルから退出する' }))

    await user.click(
      confirmDialog('チャンネルから退出する').getByRole('button', { name: 'やめる' }),
    )

    expect(screen.queryByRole('dialog', { name: 'チャンネルから退出する' })).toBeNull()
    expect(dialog.getByRole('button', { name: 'チャンネルから退出する' })).toHaveFocus()
    expect(api.calls.some((c) => c.method === 'DELETE')).toBe(false)
  })

  test('AC-F24-1 パブリックにするときは_過去の投稿と添付も見えるようになると警告し_切り替えると印が変わる', async () => {
    const api = signedIn()
    const { dialog, user } = await openDetails('/w/7/c/72', '🔒 secret')

    await user.click(dialog.getByRole('button', { name: 'パブリックにする' }))
    const confirm = confirmDialog('パブリックにする')
    expect(
      confirm.getByText(
        'ワークスペースの全員が見つけて参加でき、過去の投稿と添付も、参加した人に見えるようになります。',
      ),
    ).toBeInTheDocument()
    await user.click(confirm.getByRole('button', { name: 'パブリックにする' }))

    expect(await screen.findByRole('heading', { level: 1, name: '# secret' })).toBeInTheDocument()
    expect(api.calls.find((c) => c.method === 'PUT')?.body).toEqual({ isPrivate: false })
    expect(screen.queryByRole('dialog', { name: 'パブリックにする' })).toBeNull()
    expect(dialog.getByRole('button', { name: 'プライベートにする' })).toHaveFocus()
  })

  test('プライベートにするときも_参加していない人に見えなくなることを示して確かめる', async () => {
    const api = signedIn()
    const { dialog, user } = await openDetails('/w/7/c/71', '# design')

    await user.click(dialog.getByRole('button', { name: 'プライベートにする' }))
    const confirm = confirmDialog('プライベートにする')
    expect(
      confirm.getByText(
        '参加していない人の一覧から消え、招待された人しか参加できなくなります。今の参加者は変わりません。',
      ),
    ).toBeInTheDocument()
    await user.click(confirm.getByRole('button', { name: 'プライベートにする' }))

    expect(await screen.findByRole('heading', { level: 1, name: '🔒 design' })).toBeInTheDocument()
    expect(api.calls.find((c) => c.method === 'PUT')?.body).toEqual({ isPrivate: true })
    expect(await sidebarChannels()).toContain('🔒 design')
  })

  test('切り替えたあとの読み直しの途中でも_確認の題と文は開いたときのまま', async () => {
    const api = signedIn()
    const { dialog, user } = await openDetails('/w/7/c/71', '# design')
    await user.click(dialog.getByRole('button', { name: 'プライベートにする' }))
    // 一覧は先に新しくなり、サイドバーの読み直しは止めておく（refreshChannels は両方を待つ）
    let release = () => {}
    const sidebarAfter: FakeResponse = { status: 200, body: { channels: [], dms: [], users: {} } }
    api.on(
      'GET /api/workspaces/7/sidebar',
      () => new Promise<FakeResponse>((resolve) => (release = () => resolve(sidebarAfter))),
    )

    await user.click(
      confirmDialog('プライベートにする').getByRole('button', { name: 'プライベートにする' }),
    )
    expect(await screen.findByRole('heading', { level: 1, name: '🔒 design' })).toBeInTheDocument()

    const confirm = confirmDialog('プライベートにする')
    expect(confirm.getByText(/参加していない人の一覧から消え/)).toBeInTheDocument()
    expect(screen.queryByRole('dialog', { name: 'パブリックにする' })).toBeNull()
    release()
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'プライベートにする' })).toBeNull(),
    )
  })

  test('AC-F21-1 削除は_元に戻せないことを示す確認のあとに行い_#generalへ移る', async () => {
    const api = signedIn()
    const { dialog, user } = await openDetails('/w/7/c/71', '# design')

    await user.click(dialog.getByRole('button', { name: 'チャンネルを削除する' }))
    const confirm = confirmDialog('チャンネルを削除する')
    expect(
      confirm.getByText('# design の投稿と添付をすべて消します。元に戻せません。'),
    ).toBeInTheDocument()
    await user.click(confirm.getByRole('button', { name: '削除する' }))

    await waitFor(() =>
      expect(screen.getByRole('heading', { level: 1, name: '# general' })).toHaveFocus(),
    )
    expect(api.calls.some((c) => c.method === 'DELETE' && c.path === '/api/channels/71')).toBe(true)
    await waitFor(async () => expect(await sidebarChannels()).not.toContain('# design'))
  })

  test('チャンネルがもうなければ_理由を出し_一覧を読み直す', async () => {
    const api = signedIn()
    api.on('DELETE /api/channels/71', problem(404, 'NOT_FOUND'))
    const { dialog, user } = await openDetails('/w/7/c/71', '# design')
    await user.click(dialog.getByRole('button', { name: 'チャンネルを削除する' }))
    const before = api.calls.filter((c) => c.path === '/api/workspaces/7/channels').length

    await user.click(
      confirmDialog('チャンネルを削除する').getByRole('button', { name: '削除する' }),
    )

    expect(
      await confirmDialog('チャンネルを削除する').findByText('このチャンネルはもうありません'),
    ).toBeInTheDocument()
    await waitFor(() =>
      expect(
        api.calls.filter((c) => c.path === '/api/workspaces/7/channels').length,
      ).toBeGreaterThan(before),
    )
  })

  test('オーナーでなくなっていたら_理由を出し_役割を読み直す', async () => {
    const api = signedIn()
    api.on('PUT /api/channels/71/visibility', problem(403, 'FORBIDDEN'))
    const { dialog, user } = await openDetails('/w/7/c/71', '# design')
    await user.click(dialog.getByRole('button', { name: 'プライベートにする' }))
    const before = api.calls.filter((c) => c.path === '/api/workspaces').length

    await user.click(
      confirmDialog('プライベートにする').getByRole('button', { name: 'プライベートにする' }),
    )

    expect(
      await confirmDialog('プライベートにする').findByText(
        'オーナーではなくなったため、できませんでした',
      ),
    ).toBeInTheDocument()
    await waitFor(() =>
      expect(api.calls.filter((c) => c.path === '/api/workspaces').length).toBeGreaterThan(before),
    )
  })
})

describe('S-22 から開く D-03', () => {
  async function openFromList(name: string) {
    const view = renderApp('/w/7/channels')
    const list = await screen.findByRole('list', { name: 'チャンネル一覧' })
    await view.user.click(within(list).getByRole('button', { name: `${name} の詳細` }))
    const dialog = within(screen.getByRole('dialog', { name: 'チャンネルの詳細' }))
    return { dialog, list, ...view }
  }

  test('AC-F21-3 オーナーは参加していないパブリックの詳細を開け_概要と削除だけを出し_削除してもS-22に残る', async () => {
    signedIn()
    const { dialog, list, user } = await openFromList('random')

    expect(dialog.getByText('なんでも')).toBeInTheDocument()
    expect(dialog.getByRole('button', { name: '編集' })).toBeInTheDocument()
    expect(dialog.queryByRole('button', { name: 'チャンネルから退出する' })).toBeNull()
    expect(dialog.queryByRole('button', { name: /にする$/ })).toBeNull()
    expect(within(list).getByText('# random')).toBeInTheDocument()
    await user.click(dialog.getByRole('button', { name: 'チャンネルを削除する' }))
    await user.click(
      confirmDialog('チャンネルを削除する').getByRole('button', { name: '削除する' }),
    )

    await waitFor(() => expect(within(list).queryByText('# random')).toBeNull())
    expect(screen.getByTestId('location')).toHaveTextContent('/w/7/channels')
    expect(screen.queryByRole('dialog')).toBeNull()
    // 開いた「詳細」のボタンは行と一緒に消えるので、見出しへフォーカスを移す
    expect(screen.getByRole('heading', { level: 1, name: 'チャンネルを探す' })).toHaveFocus()
  })

  test('メンバーには_S-22に詳細を出さない', async () => {
    signedIn(DEV_AS_MEMBER)
    renderApp('/w/7/channels')
    const list = await screen.findByRole('list', { name: 'チャンネル一覧' })

    expect(within(list).queryByRole('button', { name: /の詳細$/ })).toBeNull()
  })
})
