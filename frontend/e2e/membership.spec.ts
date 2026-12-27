import { expect, test, type Browser, type Page } from '@playwright/test'
import { signUp } from './support/accounts.ts'
import { expectAccessibleScreen } from './support/checks.ts'

// 人・ワークスペース・チャンネルの変化が、ほかの人の画面に再読み込みなしで出る（docs/api.md 4.3、docs/screens.md 3.5）。
// 操作する側の画面は、それぞれの画面の E2E で確かめているので、ここでは API で操作する

/** 見られなくなってから、画面が切り替わるまでの決まり（N-41・N-42） */
const ONE_SECOND = { timeout: 1_000 }

const heading = (page: Page, name: string) => page.getByRole('heading', { level: 1, name })
const sidebar = (page: Page) => page.getByRole('navigation', { name: 'サイドバー' })
const input = (page: Page) => page.getByRole('textbox', { name: 'メッセージを入力' })
const bodies = (page: Page) => page.getByRole('log', { name: '投稿' }).getByTestId('post-body')

/** 開いている画面のログインで、API を呼ぶ */
async function call(page: Page, method: string, path: string, body?: unknown) {
  return page.evaluate(
    async ([m, p, b]) => {
      const token = /XSRF-TOKEN=([^;]+)/.exec(document.cookie)![1]
      const response = await fetch(p, {
        method: m,
        headers: { 'Content-Type': 'application/json', 'X-XSRF-TOKEN': token },
        body: b,
      })
      if (!response.ok) {
        throw new Error(`${m} ${p}: ${response.status}`)
      }
      return response.status === 204 ? null : response.json()
    },
    [method, path, body === undefined ? undefined : JSON.stringify(body)] as const,
  )
}

/** ready が届くのを待つ関数を返す。開く前に呼ぶ */
function watchReady(page: Page) {
  let ready = false
  page.on('websocket', (socket) =>
    socket.on('framereceived', ({ payload }) => {
      ready ||= String(payload).includes('"type":"ready"')
    }),
  )
  return () => expect.poll(() => ready, { timeout: 15_000 }).toBe(true)
}

/** オーナーとメンバー。どちらも #general を開いていて、つながっている */
async function team(page: Page, browser: Browser, name: string) {
  const ownerReady = watchReady(page)
  await signUp(page)
  const workspace = await call(page, 'POST', '/api/workspaces', { name })
  const path = `/api/workspaces/${workspace.id}`
  const { token } = await call(page, 'POST', `${path}/invite`)
  await page.goto(`/w/${workspace.id}`)
  await expect(heading(page, '# general')).toBeVisible()
  await ownerReady()

  const context = await browser.newContext()
  const guest = await context.newPage()
  const guestReady = watchReady(guest)
  const guestName = await signUp(guest)
  await guest.goto(`/invite/${token}`)
  await guest.getByRole('button', { name: '参加する' }).click()
  await expect(heading(guest, '# general')).toBeVisible()
  await guestReady()
  const guestId = (await call(guest, 'GET', '/api/me')).id as number
  return { id: workspace.id as number, path, token, guest, guestId, guestName, context }
}

test('UC-13 AC-F12-1 AC-F15-2 AC-F15-3 AC-F15-4 参加した人はメンバー一覧にすぐ出て_キックすると1秒以内に画面が切り替わって理由が出て_前のリンクでは戻れない', async ({
  page,
  browser,
}) => {
  await signUp(page)
  const { id } = await call(page, 'POST', '/api/workspaces', { name: 'キックの確認' })
  const { token } = await call(page, 'POST', `/api/workspaces/${id}/invite`)
  await page.goto(`/w/${id}/members`)
  const members = page.getByRole('list', { name: 'メンバー一覧' })
  await expect(members.getByRole('listitem')).toHaveCount(1)

  const context = await browser.newContext()
  try {
    const guest = await context.newPage()
    const ready = watchReady(guest)
    const username = await signUp(guest)
    const mine = await call(guest, 'POST', '/api/workspaces', { name: '自分の場所' })
    await guest.goto(`/invite/${token}`)
    await guest.getByRole('button', { name: '参加する' }).click()
    await expect(input(guest)).toBeVisible()
    await ready()
    await expect(members.getByRole('listitem')).toHaveCount(2)

    await page.getByRole('button', { name: `${username} をキック` }).click()
    const kicked = page.waitForResponse((r) => r.request().method() === 'DELETE')
    await page.getByRole('dialog').getByRole('button', { name: 'キックする' }).click()
    expect((await kicked).status()).toBe(204)

    await expect(guest.getByText('キックの確認から退出させられました')).toBeVisible(ONE_SECOND)
    await expect(guest).toHaveURL(`/w/${mine.id}/c/${mine.generalChannelId}`)
    await expectAccessibleScreen(guest)
    // 帯が出ていても、入力欄が画面に収まる。自分のワークスペースは、つながったまま使える
    await expect(input(guest)).toBeInViewport({ ratio: 1 })
    await input(guest).fill('まだ使える')
    await input(guest).press('Enter')
    await expect(bodies(guest)).toHaveText(['まだ使える'])
    await guest.getByRole('button', { name: '閉じる' }).click()
    await expect(guest.getByText(/退出させられました/)).toBeHidden()

    await guest.goto(`/w/${id}/members`)
    await expect(heading(guest, '見つかりません')).toBeVisible()
    await guest.goto(`/invite/${token}`)
    await expect(guest.getByRole('button', { name: '参加する' })).toBeHidden()
  } finally {
    await context.close()
  }
})

test('UC-03 UC-11 AC-F20-1 AC-F23-1 AC-F24-2 AC-F25-1 AC-F27-3 AC-F21-1 チャンネルの変化が_ほかの人の画面にすぐ出て_外された・消えたときは_#general へ移って理由が出る', async ({
  page,
  browser,
}) => {
  const { path, guest, guestId, context } = await team(page, browser, 'チャンネルの変化')
  try {
    // 作ったパブリックが、探している人の一覧に出る。参加して会話する
    await sidebar(guest).getByRole('link', { name: 'チャンネルを探す' }).click()
    const list = guest.getByRole('list', { name: 'チャンネル一覧' })
    await expect(list.getByRole('listitem')).toHaveCount(1)
    const open = (await call(page, 'POST', `${path}/channels`, { name: 'open' })).conversationId
    await call(page, 'POST', `/api/conversations/${open}/posts`, {
      clientPostId: crypto.randomUUID(),
      body: '参加の前の話',
    })
    await guest.getByRole('button', { name: 'open に参加する' }).click()
    await expect(heading(guest, '# open')).toBeVisible()
    await sidebar(page).getByRole('link', { name: '# open' }).click()
    await expect(page.getByRole('button', { name: '参加者 2人' })).toBeVisible()
    await input(guest).fill('来ました')
    await input(guest).press('Enter')
    await expect(bodies(page)).toHaveText(['参加の前の話', '来ました'])

    // 名前と公開の範囲
    await call(page, 'PATCH', `/api/channels/${open}`, { name: 'renamed' })
    await expect(heading(guest, '# renamed')).toBeVisible()
    await call(page, 'PUT', `/api/channels/${open}/visibility`, { isPrivate: true })
    await expect(heading(guest, '🔒 renamed')).toBeVisible()
    await expect(sidebar(guest).getByRole('link', { name: '🔒 renamed' })).toBeVisible()

    // 外されると #general へ移る
    await call(page, 'DELETE', `/api/channels/${open}/members/${guestId}`)
    await expect(guest.getByText('renamedから外されました')).toBeVisible(ONE_SECOND)
    await expect(heading(guest, '# general')).toBeVisible()
    await expect(sidebar(guest).getByRole('link', { name: '🔒 renamed' })).toBeHidden()

    // もう一度招待すると、サイドバーに出て、過去の投稿も読める
    await call(page, 'POST', `/api/channels/${open}/members`, { userIds: [guestId] })
    await sidebar(guest).getByRole('link', { name: '🔒 renamed' }).click()
    await expect(bodies(guest)).toHaveText(['参加の前の話', '来ました'])

    // 画面から削除する。消した本人は理由を見ず、開いていた人は理由つきで移る
    await page.getByRole('button', { name: '🔒 renamed' }).click()
    await page.getByRole('button', { name: 'チャンネルを削除する' }).click()
    await page
      .getByRole('dialog')
      .last()
      .getByRole('button', { name: '削除する', exact: true })
      .click()
    await expect(heading(page, '# general')).toBeVisible()
    await expect(guest.getByText('renamedは削除されました')).toBeVisible(ONE_SECOND)
    await expect(heading(guest, '# general')).toBeVisible()
    await expect(page.getByText(/削除されました/)).toBeHidden()
    await expect(page.getByRole('dialog')).toBeHidden()
  } finally {
    await context.close()
  }
})

test('AC-F16-1 AC-F16-3 AC-F16-2 ワークスペースの名前・役割の変化がすぐ出て_削除すると1秒以内に切り替わる', async ({
  page,
  browser,
}) => {
  const { id, path, guest, guestId, context } = await team(page, browser, '前の名前')
  try {
    await call(page, 'PATCH', path, { name: '次の名前' })
    await expect(guest.getByRole('button', { name: /^次の名前/ })).toBeVisible()

    const addChannel = (p: Page) => sidebar(p).getByRole('button', { name: 'チャンネルを作る' })
    await expect(addChannel(page)).toBeVisible()
    await expect(addChannel(guest)).toBeHidden()
    await call(page, 'PUT', `${path}/owner`, { userId: guestId })
    await expect(addChannel(guest)).toBeVisible()
    await expect(addChannel(page)).toBeHidden()

    await call(guest, 'POST', `/api/workspaces/${id}/deletion`, { name: '次の名前' })
    await expect(page.getByText('次の名前は削除されました')).toBeVisible(ONE_SECOND)
    await expect(heading(page, 'ワークスペースがありません')).toBeVisible()
    await expectAccessibleScreen(page)
  } finally {
    await context.close()
  }
})

test('AC-F03-1 表示名を変えると_ほかの人が開いている過去の投稿の表示も変わる', async ({
  page,
  browser,
}) => {
  const { guest, guestName, context } = await team(page, browser, '表示名の確認')
  try {
    await input(guest).fill('名前を変える前の投稿')
    await input(guest).press('Enter')
    const log = page.getByRole('log', { name: '投稿' })
    await expect(log.getByRole('button', { name: guestName })).toBeVisible()

    await call(guest, 'PATCH', '/api/me', { displayName: '新しい名前' })

    await expect(log.getByRole('button', { name: '新しい名前' })).toBeVisible()
    await expect(log.getByRole('button', { name: guestName })).toBeHidden()
  } finally {
    await context.close()
  }
})
