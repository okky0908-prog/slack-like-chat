import { screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { clearCookies, fakeApi, problem, type FakeResponse } from '../test/fakeApi'
import { renderApp } from '../test/renderApp'

const DEV = { id: 7, name: '開発', role: 'owner', generalChannelId: 70 }
const DEV_AS_MEMBER = { ...DEV, role: 'member' }

function person(id: number, username: string, displayName: string, role = 'member') {
  return { id, username, displayName, statusText: '', avatarUrl: null, role }
}

const ALICE = person(1, 'alice', 'アリス', 'owner')
const BOB = person(2, 'bob', 'ボブ')
const CAROL = person(3, 'carol', 'キャロル')
const DAVE = person(4, 'dave', 'デイブ')

interface FakeChannel {
  conversationId: number
  name: string
  description: string
  isPrivate: boolean
  isGeneral: boolean
  participants: number[]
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
 * 参加者の状態を持つ偽のサーバー。見るのはアリス（id 1）。招待・外すで、参加者と一覧の参加者の数が変わる。
 * `#general` は全員、`#design`（パブリック）と `🔒 secret` はアリスとボブが参加している
 */
function signedIn(workspace: unknown = DEV, members = [ALICE, BOB, CAROL, DAVE]) {
  const channels: FakeChannel[] = [
    {
      conversationId: 70,
      name: 'general',
      description: '全員の連絡',
      isPrivate: false,
      isGeneral: true,
      participants: members.map((m) => m.id),
    },
    {
      conversationId: 71,
      name: 'design',
      description: '見た目の相談',
      isPrivate: false,
      isGeneral: false,
      participants: [1, 2],
    },
    {
      conversationId: 72,
      name: 'secret',
      description: '',
      isPrivate: true,
      isGeneral: false,
      participants: [1, 2],
    },
  ]
  const listing = () =>
    channels.map(({ participants, ...c }) => ({
      ...c,
      memberCount: participants.length,
      joined: participants.includes(1),
    }))
  const channelOf = (path: string) =>
    channels.find((c) => String(c.conversationId) === path.split('/')[3])
  const api = fakeApi()
    .on('GET /api/me', { status: 200, body: ALICE })
    .on('GET /api/workspaces', { status: 200, body: [workspace] })
    .on('GET /api/workspaces/7/members', { status: 200, body: members })
    .on('GET /api/workspaces/7/channels', () => ({ status: 200, body: listing() }))
    .on('GET /api/workspaces/7/sidebar', () => ({
      status: 200,
      body: {
        dms: [],
        users: {},
        channels: listing()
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
  for (const channel of channels) {
    const id = channel.conversationId
    api
      .on(`GET /api/channels/${id}/members`, (): FakeResponse => ({
        status: 200,
        // オーナーが先頭で、あとは表示名の順（docs/api.md 2.2）。ここでは ID の順で足りる
        body: members.filter((m) => channel.participants.includes(m.id)),
      }))
      .on(`POST /api/channels/${id}/members`, (call): FakeResponse => {
        const target = channelOf(call.path)
        const { userIds } = call.body as { userIds: number[] }
        for (const userId of userIds) {
          if (target && !target.participants.includes(userId)) {
            target.participants.push(userId)
          }
        }
        return { status: 204 }
      })
    for (const member of members) {
      api.on(`DELETE /api/channels/${id}/members/${member.id}`, (call): FakeResponse => {
        const target = channelOf(call.path)
        if (target) {
          target.participants = target.participants.filter((p) => p !== member.id)
        }
        return { status: 204 }
      })
    }
  }
  return api
}

/** S-20 でチャンネルを開き、見出しの名前から D-03 を開く */
async function openDetails(path: string, label: string) {
  const view = renderApp(path)
  const heading = await screen.findByRole('heading', { level: 1, name: label })
  await view.user.click(within(heading).getByRole('button', { name: label }))
  const dialog = within(screen.getByRole('dialog', { name: 'チャンネルの詳細' }))
  return { dialog, ...view }
}

async function participantNames(dialog: ReturnType<typeof within>) {
  const list = await dialog.findByRole('list', { name: '参加者' })
  return within(list)
    .getAllByTestId('participant-name')
    .map((name) => name.textContent)
}

function inviteDialog() {
  return within(screen.getByRole('dialog', { name: '人を招待する' }))
}

describe('S-20 の見出しの説明と参加者の数', () => {
  test('見出しに説明と参加者の数を出し_数を押すとD-03の参加者へフォーカスが移る', async () => {
    signedIn()
    const view = renderApp('/w/7/c/71')

    expect(await screen.findByText('見た目の相談')).toBeInTheDocument()
    await view.user.click(await screen.findByRole('button', { name: '参加者 2人' }))

    const dialog = within(screen.getByRole('dialog', { name: 'チャンネルの詳細' }))
    expect(dialog.getByRole('heading', { name: '参加者' })).toHaveFocus()
  })

  test('#generalでも_説明と参加者の数を出す', async () => {
    signedIn()
    renderApp('/w/7/c/70')

    expect(await screen.findByText('全員の連絡')).toBeInTheDocument()
    expect(await screen.findByRole('button', { name: '参加者 4人' })).toBeInTheDocument()
  })
})

describe('D-03 チャンネルの詳細：参加者', () => {
  test('AC-F27-1 参加者の一覧と人数を出し_ワークスペースのオーナーには印を付ける', async () => {
    signedIn()
    const { dialog } = await openDetails('/w/7/c/71', '# design')

    expect(await participantNames(dialog)).toEqual(['アリス', 'ボブ'])
    const list = dialog.getByRole('list', { name: '参加者' })
    expect(within(list).getByText('オーナー')).toBeInTheDocument()
    expect(dialog.getByText('2人')).toBeInTheDocument()
  })

  test('AC-F27-2 オーナーは自分のほかの人を_確認のあとに外せ_一覧と見出しの数が変わる', async () => {
    const api = signedIn()
    const { dialog, user } = await openDetails('/w/7/c/71', '# design')
    await participantNames(dialog)

    expect(dialog.queryByRole('button', { name: 'アリス を外す' })).toBeNull()
    await user.click(dialog.getByRole('button', { name: 'ボブ を外す' }))
    const confirm = within(screen.getByRole('dialog', { name: 'チャンネルから外す' }))
    expect(
      confirm.getByText(
        'ボブ さんは、すぐにこのチャンネルを見られなくなります。パブリックなので、また参加できます。',
      ),
    ).toBeInTheDocument()
    await user.click(confirm.getByRole('button', { name: '外す' }))

    await waitFor(async () => expect(await participantNames(dialog)).toEqual(['アリス']))
    expect(
      api.calls.some((c) => c.method === 'DELETE' && c.path === '/api/channels/71/members/2'),
    ).toBe(true)
    expect(screen.queryByRole('dialog', { name: 'チャンネルから外す' })).toBeNull()
    // 押したボタンは行と一緒に消えるので、参加者の見出しへフォーカスを移す
    expect(dialog.getByRole('heading', { name: '参加者' })).toHaveFocus()
    await user.click(dialog.getByRole('button', { name: '閉じる' }))
    expect(await screen.findByRole('button', { name: '参加者 1人' })).toBeInTheDocument()
  })

  test('プライベートから外すときは_招待されないと戻れないことを示す', async () => {
    signedIn()
    const { dialog, user } = await openDetails('/w/7/c/72', '🔒 secret')
    await participantNames(dialog)

    await user.click(dialog.getByRole('button', { name: 'ボブ を外す' }))

    expect(
      within(screen.getByRole('dialog', { name: 'チャンネルから外す' })).getByText(
        'ボブ さんは、すぐにこのチャンネルを見られなくなります。プライベートなので、招待されないと戻れません。',
      ),
    ).toBeInTheDocument()
  })

  test('AC-F27-2 メンバーには_外すを出さない', async () => {
    signedIn(DEV_AS_MEMBER)
    const { dialog } = await openDetails('/w/7/c/71', '# design')

    expect(await participantNames(dialog)).toEqual(['アリス', 'ボブ'])
    expect(dialog.queryByRole('button', { name: /を外す$/ })).toBeNull()
  })

  test('AC-F26-2 #generalでは_外すも招待するも出さない', async () => {
    signedIn()
    const { dialog } = await openDetails('/w/7/c/70', '# general')

    expect(await participantNames(dialog)).toEqual(['アリス', 'ボブ', 'キャロル', 'デイブ'])
    expect(dialog.queryByRole('button', { name: /を外す$/ })).toBeNull()
    expect(dialog.queryByRole('button', { name: '招待する' })).toBeNull()
  })

  test.each([
    [problem(404, 'NOT_FOUND'), 'その人は、もうこのチャンネルに参加していません'],
    [problem(403, 'FORBIDDEN'), 'オーナーではなくなったため、できませんでした'],
  ])('外せなかったら_理由を出し_参加者を読み直す（%#）', async (response, message) => {
    const api = signedIn().on('DELETE /api/channels/71/members/2', response)
    const { dialog, user } = await openDetails('/w/7/c/71', '# design')
    await participantNames(dialog)
    const before = api.calls.filter((c) => c.path === '/api/channels/71/members').length

    await user.click(dialog.getByRole('button', { name: 'ボブ を外す' }))
    const confirm = within(screen.getByRole('dialog', { name: 'チャンネルから外す' }))
    await user.click(confirm.getByRole('button', { name: '外す' }))

    expect(await confirm.findByText(message)).toBeInTheDocument()
    await waitFor(() =>
      expect(api.calls.filter((c) => c.path === '/api/channels/71/members').length).toBeGreaterThan(
        before,
      ),
    )
  })

  test('外すのをやめると_確認を閉じて外すのボタンへフォーカスが戻り_ほかの失敗は理由だけを出す', async () => {
    signedIn().on('DELETE /api/channels/71/members/2', problem(503, 'UNAVAILABLE'))
    const { dialog, user } = await openDetails('/w/7/c/71', '# design')
    await participantNames(dialog)

    await user.click(dialog.getByRole('button', { name: 'ボブ を外す' }))
    const confirm = within(screen.getByRole('dialog', { name: 'チャンネルから外す' }))
    await user.click(confirm.getByRole('button', { name: '外す' }))
    expect(await confirm.findByText('しばらくしてからやり直してください')).toBeInTheDocument()
    await user.click(confirm.getByRole('button', { name: 'やめる' }))

    expect(screen.queryByRole('dialog', { name: 'チャンネルから外す' })).toBeNull()
    expect(dialog.getByRole('button', { name: 'ボブ を外す' })).toHaveFocus()
    expect(await participantNames(dialog)).toEqual(['アリス', 'ボブ'])
  })

  test('参加者を読めなかったら_理由と_もう一度試すを出す', async () => {
    const api = signedIn().on('GET /api/channels/71/members', problem(500, 'INTERNAL'))
    const { dialog, user } = await openDetails('/w/7/c/71', '# design')

    expect(await dialog.findByRole('button', { name: 'もう一度試す' })).toBeInTheDocument()
    api.on('GET /api/channels/71/members', { status: 200, body: [ALICE] })
    await user.click(dialog.getByRole('button', { name: 'もう一度試す' }))

    expect(await participantNames(dialog)).toEqual(['アリス'])
  })
})

describe('D-04 人を招待する', () => {
  test('パブリックには_招待するを出さない', async () => {
    signedIn()
    const { dialog } = await openDetails('/w/7/c/71', '# design')
    await participantNames(dialog)

    expect(dialog.queryByRole('button', { name: '招待する' })).toBeNull()
  })

  test('AC-F23-2 AC-F23-1 まだ参加していないメンバーだけを候補に出し_絞り込んで複数選んで招待できる', async () => {
    const api = signedIn(DEV_AS_MEMBER)
    const { dialog, user } = await openDetails('/w/7/c/72', '🔒 secret')
    await participantNames(dialog)

    await user.click(dialog.getByRole('button', { name: '招待する' }))
    const invite = inviteDialog()
    expect(invite.getByText('招待した人は、過去の投稿も読めるようになります')).toBeInTheDocument()
    const candidates = await invite.findByRole('group', { name: '招待する人' })
    expect(within(candidates).getAllByRole('checkbox')).toHaveLength(2)
    expect(within(candidates).getByRole('checkbox', { name: /キャロル/ })).toBeInTheDocument()
    expect(within(candidates).getByRole('checkbox', { name: /デイブ/ })).toBeInTheDocument()
    await user.type(invite.getByLabelText('絞り込み'), 'キャ')
    expect(within(candidates).getAllByRole('checkbox')).toHaveLength(1)
    await user.click(within(candidates).getByRole('checkbox', { name: /キャロル/ }))
    await user.clear(invite.getByLabelText('絞り込み'))
    await user.click(within(candidates).getByRole('checkbox', { name: /デイブ/ }))
    expect(invite.getByText('2人を選んでいます')).toBeInTheDocument()
    await user.click(invite.getByRole('button', { name: '招待する' }))

    await waitFor(() => expect(screen.queryByRole('dialog', { name: '人を招待する' })).toBeNull())
    expect(api.calls.find((c) => c.method === 'POST')?.body).toEqual({ userIds: [3, 4] })
    await waitFor(async () =>
      expect(await participantNames(dialog)).toEqual(['アリス', 'ボブ', 'キャロル', 'デイブ']),
    )
    expect(dialog.getByRole('button', { name: '招待する' })).toHaveFocus()
  })

  test('だれも選ばなければ招待できず_候補がいなければそのことを出す', async () => {
    signedIn(DEV, [ALICE, BOB, CAROL])
    const { dialog, user } = await openDetails('/w/7/c/72', '🔒 secret')
    await participantNames(dialog)

    await user.click(dialog.getByRole('button', { name: '招待する' }))
    const candidates = await inviteDialog().findByRole('group', { name: '招待する人' })
    expect(inviteDialog().getByRole('button', { name: '招待する' })).toBeDisabled()
    await user.click(within(candidates).getByRole('checkbox', { name: /キャロル/ }))
    await user.click(inviteDialog().getByRole('button', { name: '招待する' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '人を招待する' })).toBeNull())
    await waitFor(async () => expect(await participantNames(dialog)).toHaveLength(3))
    await user.click(dialog.getByRole('button', { name: '招待する' }))

    expect(await inviteDialog().findByText('招待できるメンバーはいません')).toBeInTheDocument()
  })

  test('絞り込みに合う人がいなければ_見つかりませんを出す', async () => {
    signedIn()
    const { dialog, user } = await openDetails('/w/7/c/72', '🔒 secret')
    await participantNames(dialog)
    await user.click(dialog.getByRole('button', { name: '招待する' }))
    await inviteDialog().findByRole('group', { name: '招待する人' })

    await user.type(inviteDialog().getByLabelText('絞り込み'), 'zzz')

    expect(inviteDialog().getByText('見つかりません')).toBeInTheDocument()
  })

  test('AC-F23-4 101人を選ぶと_100人までであることを示し_招待できない', async () => {
    const many = Array.from({ length: 101 }, (_, i) => person(100 + i, `user${i}`, `人${i}`))
    signedIn(DEV, [ALICE, BOB, ...many])
    const { dialog, user } = await openDetails('/w/7/c/72', '🔒 secret')
    await participantNames(dialog)
    await user.click(dialog.getByRole('button', { name: '招待する' }))
    const candidates = await inviteDialog().findByRole('group', { name: '招待する人' })
    const boxes = within(candidates).getAllByRole('checkbox')

    for (const box of boxes.slice(0, 100)) {
      await user.click(box)
    }
    expect(inviteDialog().getByRole('button', { name: '招待する' })).toBeEnabled()
    await user.click(boxes[100])

    expect(inviteDialog().getByText('一度に招待できるのは100人までです')).toBeInTheDocument()
    expect(inviteDialog().getByRole('button', { name: '招待する' })).toBeDisabled()
  }, 30_000)

  /** 秘密のチャンネルで D-04 を開き、キャロルを選んで招待する。招待は response で断られる */
  async function inviteCarolRefused(response: FakeResponse) {
    const api = signedIn().on('POST /api/channels/72/members', response)
    const { dialog, user } = await openDetails('/w/7/c/72', '🔒 secret')
    await participantNames(dialog)
    await user.click(dialog.getByRole('button', { name: '招待する' }))
    const candidates = await inviteDialog().findByRole('group', { name: '招待する人' })
    const before = api.calls.filter((c) => c.path === '/api/workspaces/7/channels').length
    await user.click(within(candidates).getByRole('checkbox', { name: /キャロル/ }))
    await user.click(inviteDialog().getByRole('button', { name: '招待する' }))
    return { api, before }
  }

  test.each([
    [
      problem(404, 'NOT_FOUND'),
      '招待できない人がいたか、チャンネルがもうありません。一覧を読み直したので、選び直してください',
    ],
    [problem(403, 'FORBIDDEN'), 'パブリックになったため、招待できません'],
  ])('招待できなかったら_理由を出し_候補と一覧を読み直す（%#）', async (response, message) => {
    const { api, before } = await inviteCarolRefused(response)

    expect(await inviteDialog().findByText(message)).toBeInTheDocument()
    await waitFor(() =>
      expect(
        api.calls.filter((c) => c.path === '/api/workspaces/7/channels').length,
      ).toBeGreaterThan(before),
    )
  })

  test('AC-F23-4 サーバーに人数の上限で断られたら_100人までであることを示す', async () => {
    await inviteCarolRefused(
      problem(400, 'VALIDATION_ERROR', { errors: [{ field: 'userIds', code: 'TOO_MANY' }] }),
    )

    expect(await inviteDialog().findByText('一度に招待できるのは100人までです')).toBeInTheDocument()
  })

  test('選んだ人をもう一度押すと外れ_ほかの失敗は理由だけを出す', async () => {
    const api = signedIn().on('POST /api/channels/72/members', problem(503, 'UNAVAILABLE'))
    const { dialog, user } = await openDetails('/w/7/c/72', '🔒 secret')
    await participantNames(dialog)
    await user.click(dialog.getByRole('button', { name: '招待する' }))
    const candidates = await inviteDialog().findByRole('group', { name: '招待する人' })

    await user.click(within(candidates).getByRole('checkbox', { name: /キャロル/ }))
    await user.click(within(candidates).getByRole('checkbox', { name: /デイブ/ }))
    await user.click(within(candidates).getByRole('checkbox', { name: /キャロル/ }))
    expect(inviteDialog().getByText('1人を選んでいます')).toBeInTheDocument()
    await user.click(inviteDialog().getByRole('button', { name: '招待する' }))

    expect(
      await inviteDialog().findByText('しばらくしてからやり直してください'),
    ).toBeInTheDocument()
    expect(api.calls.find((c) => c.method === 'POST')?.body).toEqual({ userIds: [4] })
  })

  test('候補を読めなかったら_理由と_もう一度試すを出す', async () => {
    const api = signedIn().on('GET /api/workspaces/7/members', problem(500, 'INTERNAL'))
    const { dialog, user } = await openDetails('/w/7/c/72', '🔒 secret')
    await participantNames(dialog)
    await user.click(dialog.getByRole('button', { name: '招待する' }))

    expect(await inviteDialog().findByRole('button', { name: 'もう一度試す' })).toBeInTheDocument()
    api.on('GET /api/workspaces/7/members', { status: 200, body: [ALICE, BOB, CAROL] })
    await user.click(inviteDialog().getByRole('button', { name: 'もう一度試す' }))

    const candidates = await inviteDialog().findByRole('group', { name: '招待する人' })
    expect(within(candidates).getAllByRole('checkbox')).toHaveLength(1)
  })
})
