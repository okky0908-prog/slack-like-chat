import { execFileSync } from 'node:child_process'
import { expect, test, type Page } from '@playwright/test'
import { openWorkspaceSettings, PASSWORD, signUp } from './support/accounts.ts'
import { expectAccessibleScreen } from './support/checks.ts'

// 取りこぼしの補完（F-40）と下書き（F-42）。本物のサーバー2台につなぐ

const OFFLINE = 'つながっていません。つなぎ直しています'
const bodies = (page: Page) => page.getByRole('log', { name: '投稿' }).getByTestId('post-body')
const input = (page: Page) => page.getByRole('textbox', { name: 'メッセージを入力' })

/** WebSocket を切ったり、知らせだけを捨てたりできるようにする。開く前に呼ぶ */
async function controlSocket(page: Page) {
  let blocked = false
  let muted = false
  let readies = 0
  let drops: (() => Promise<void>)[] = []
  await page.routeWebSocket('**/ws', (ws) => {
    if (blocked) {
      void ws.close({ code: 1012 })
      return
    }
    const server = ws.connectToServer()
    server.onMessage((message) => {
      if (String(message).includes('"type":"ready"')) {
        readies += 1
      }
      if (!(muted && String(message).includes('"type":"post.changed"'))) {
        ws.send(message)
      }
    })
    drops.push(async () => {
      await server.close()
      await ws.close({ code: 1012 })
    })
  })
  return {
    ready: () => expect.poll(() => readies, { timeout: 15_000 }).toBeGreaterThanOrEqual(1),
    cut: async () => {
      blocked = true
      const now = drops
      drops = []
      await Promise.all(now.map((drop) => drop()))
      await expect(page.getByText(OFFLINE)).toBeVisible()
    },
    restore: () => {
      blocked = false
    },
    mute: () => {
      muted = true
    },
  }
}

/** 開いている会話で、API を順に呼ぶ。`post` は本文、`edit` と `remove` は seq で選ぶ */
async function act(
  page: Page,
  steps: ({ post: string } | { edit: number; body: string } | { remove: number })[],
) {
  await page.evaluate(async (all) => {
    const path = `/api/conversations/${location.pathname.split('/').at(-1)}/posts`
    const token = /XSRF-TOKEN=([^;]+)/.exec(document.cookie)![1]
    const call = async (method: string, url: string, body?: unknown) => {
      const response = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json', 'X-XSRF-TOKEN': token },
        body: body === undefined ? undefined : JSON.stringify(body),
      })
      if (!response.ok) {
        throw new Error(`${method} ${url}: ${response.status}`)
      }
      return response.json()
    }
    const idOf = async (seq: number) =>
      (await call('GET', `${path}?before=${seq + 1}`)).posts.at(-1).id as number
    for (const step of all) {
      if ('post' in step) {
        await call('POST', path, { clientPostId: crypto.randomUUID(), body: step.post })
      } else if ('edit' in step) {
        await call('PATCH', `/api/posts/${await idOf(step.edit)}`, { body: step.body })
      } else {
        await call('DELETE', `/api/posts/${await idOf(step.remove)}`)
      }
    }
  }, steps)
}

const posts = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => ({ post: `${from + i}番` }))

/** オーナーがワークスペースを作り、招待リンクの道を返す。オーナーは #general を開いている */
async function createWorkspace(page: Page) {
  await signUp(page)
  await page.getByRole('button', { name: 'ワークスペースを作る' }).click()
  const dialog = page.getByRole('dialog', { name: 'ワークスペースを作る' })
  await dialog.getByLabel('名前').fill('取りこぼしの確認')
  await dialog.getByRole('button', { name: '作る' }).click()
  await expect(input(page)).toBeVisible()
  const general = page.url()
  await openWorkspaceSettings(page)
  const section = page.getByRole('region', { name: '招待リンク' })
  await section.getByRole('button', { name: '発行する' }).click()
  const link = new URL(await section.getByLabel('招待リンク').inputValue()).pathname
  await page.goto(general)
  await expect(input(page)).toBeVisible()
  return link
}

async function join(page: Page, link: string) {
  const username = await signUp(page)
  await page.goto(link)
  await page.getByRole('button', { name: '参加する' }).click()
  await expect(input(page)).toBeVisible()
  return username
}

test('UC-10 AC-F40-1 AC-F42-1 切れている間の投稿・編集・削除が_つながると10秒以内に抜けも重複もなく出て_書きかけも残っている', async ({
  page,
  browser,
}) => {
  const link = await createWorkspace(page)
  await act(page, posts(1, 60))
  const context = await browser.newContext()
  try {
    const guest = await context.newPage()
    const socket = await controlSocket(guest)
    await join(guest, link)
    await socket.ready()
    // 最新の50件より前の投稿も、画面に出しておく
    await expect(bodies(guest)).toHaveCount(50)
    await expect(bodies(guest).last()).toBeInViewport()
    await guest.getByRole('log', { name: '投稿' }).evaluate((e) => (e.scrollTop = 0))
    await expect(bodies(guest)).toHaveCount(60)
    await input(guest).fill('書きかけ')

    await socket.cut()
    await act(page, [
      ...posts(61, 62),
      { edit: 2, body: '2番を直した' },
      { remove: 3 },
      { remove: 61 },
      { edit: 62, body: '62番を直した' },
    ])
    await expect(bodies(guest)).toHaveCount(60)

    socket.restore()
    await expect(guest.getByText(OFFLINE)).toBeHidden({ timeout: 15_000 })
    const expected = posts(1, 60).map((p) => p.post)
    expected[1] = '2番を直した'
    expected.splice(2, 1)
    expected.push('62番を直した')
    await expect(bodies(guest)).toHaveText(expected, { timeout: 10_000 })

    // 開き直しても、書きかけが残っている
    await expect(input(guest)).toHaveValue('書きかけ')
    await guest.reload()
    await expect(input(guest)).toHaveValue('書きかけ')
    await expectAccessibleScreen(guest)
    await input(guest).press('Enter')
    await expect(bodies(guest).last()).toHaveText('書きかけ')
    await expect(guest.getByText('送信中…')).toBeHidden()
    await guest.reload()
    await expect(bodies(guest).last()).toHaveText('書きかけ')
    await expect(input(guest)).toHaveValue('')
  } finally {
    await context.close()
  }
})

test('AC-F40-1 切れている間の変更が200件を超えたら_最新に入れ替わる', async ({ page, browser }) => {
  const link = await createWorkspace(page)
  await act(page, posts(1, 3))
  const context = await browser.newContext()
  try {
    const guest = await context.newPage()
    const socket = await controlSocket(guest)
    await join(guest, link)
    await socket.ready()
    await expect(bodies(guest)).toHaveText(['1番', '2番', '3番'])

    await socket.cut()
    await act(page, posts(4, 204))
    socket.restore()

    await expect(bodies(guest)).toHaveText(
      posts(155, 204).map((p) => p.post),
      { timeout: 15_000 },
    )
  } finally {
    await context.close()
  }
})

test('AC-F40-2 つながったまま知らせが届かなくても_60秒ごとの確認で出る', async ({
  page,
  browser,
}) => {
  const link = await createWorkspace(page)
  const context = await browser.newContext()
  try {
    const guest = await context.newPage()
    const socket = await controlSocket(guest)
    await guest.clock.install()
    // つながったときの確認が終わってから投稿する。終わる前だと、その確認で出てしまう
    const checked = guest.waitForResponse((r) => r.url().includes('/changes?'))
    await join(guest, link)
    await socket.ready()
    await checked
    socket.mute()
    await act(page, [{ post: '届かない' }])
    await expect(bodies(page)).toHaveText(['届かない'])
    await expect(bodies(guest)).toHaveCount(0)

    await guest.clock.fastForward(60_000)

    await expect(bodies(guest)).toHaveText(['届かない'])
    await expect(guest.getByText(OFFLINE)).toBeHidden()
  } finally {
    await context.close()
  }
})

test('AC-F40-3 AC-F42-5 切れている間にキックされた人には_その間の投稿を渡さず_下書きも消える', async ({
  page,
  browser,
}) => {
  const link = await createWorkspace(page)
  await act(page, [{ post: 'いた間の話' }])
  const context = await browser.newContext()
  try {
    const guest = await context.newPage()
    const socket = await controlSocket(guest)
    const username = await join(guest, link)
    await socket.ready()
    await input(guest).fill('書きかけ')
    const drafts = () =>
      guest.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('chat:draft:')))
    expect(await drafts()).toHaveLength(1)
    const general = page.url()
    const changes = `/api/conversations/${general.split('/').at(-1)}/changes?since=0`
    expect((await guest.request.get(changes)).status()).toBe(200)
    await socket.cut()

    await page.getByRole('link', { name: 'メンバー', exact: true }).click()
    await page.getByRole('button', { name: `${username} をキック` }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'キックする' }).click()
    await expect(page.getByRole('dialog')).toBeHidden()
    await page.goto(general)
    await act(page, [{ post: 'いなくなったあとの話' }])

    const refused = guest.waitForResponse((r) => r.url().includes('/changes?since='))
    socket.restore()
    expect((await refused).status()).toBe(404)
    await expect.poll(drafts).toEqual([])
    await expect(guest.getByText('いなくなったあとの話')).toBeHidden()
  } finally {
    await context.close()
  }
})

test('AC-F42-3 AC-F42-4 期限が切れても書きかけは残り_ログアウトすると消える', async ({ page }) => {
  const username = await signUp(page)
  await page.getByRole('button', { name: 'ワークスペースを作る' }).click()
  const dialog = page.getByRole('dialog', { name: 'ワークスペースを作る' })
  await dialog.getByLabel('名前').fill('下書きの確認')
  await dialog.getByRole('button', { name: '作る' }).click()
  await input(page).fill('書きかけ')
  const logIn = async () => {
    await page.getByLabel('ユーザーID').fill(username)
    await page.getByLabel('パスワード', { exact: true }).fill(PASSWORD)
    await page.getByRole('button', { name: 'ログイン', exact: true }).click()
  }

  // ログインの Cookie が消えた状態で、画面を移る
  await page.context().clearCookies()
  await page.getByRole('link', { name: 'メンバー', exact: true }).click()
  await expect(page.getByText(/もう一度ログインしてください/)).toBeVisible()
  await logIn()
  await page.getByRole('link', { name: '# general' }).click()
  await expect(input(page)).toHaveValue('書きかけ')

  await page.getByRole('button', { name: /自分のメニュー/ }).click()
  await page.getByRole('button', { name: 'ログアウト' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'ログイン' })).toBeVisible()
  await logIn()
  await expect(page.getByRole('heading', { level: 1, name: '# general' })).toBeVisible()
  await expect(input(page)).toHaveValue('')
})

test('N-10 AC-F40-1 つながっているサーバーが止まると_もう片方へつなぎ直し_その間の投稿も抜けも重複もなく出る', async ({
  page,
  browser,
}) => {
  test.setTimeout(180_000)
  const servers = (...args: string[]) =>
    execFileSync('docker', ['compose', '--profile', 'servers', ...args], {
      cwd: '..',
      stdio: 'pipe',
    })
  const context = await browser.newContext()
  try {
    const link = await createWorkspace(page)
    const other = await context.newPage()
    let readies = 0
    other.on('websocket', (socket) =>
      socket.on('framereceived', ({ payload }) => {
        readies += String(payload).includes('"type":"ready"') ? 1 : 0
      }),
    )
    await join(other, link)

    // 止めた直後は、振り分け役が、つなげなかった要求に 504 を返すことがある（サーバーには届いていない）。人が送り直すのと同じにする
    const postUntilSaved = (body: string) =>
      expect(() => act(page, [{ post: body }])).toPass({ timeout: 20_000 })

    // 1台目を止めると、どちらの画面も2台目につながる。1台目を戻してから2台目を止めると、必ずつなぎ直しになる
    servers('stop', 'api1')
    await postUntilSaved('1台目が止まっている')
    await expect(bodies(other)).toHaveText(['1台目が止まっている'], { timeout: 30_000 })
    servers('up', '-d', '--wait', '--no-recreate', 'api1')
    // 戻った1台目が振り分け先に入るまで待つ（lb/nginx.conf の名前の引き直しは5秒ごと）
    const upstreams = new Set<string>()
    await expect
      .poll(
        async () => {
          const response = await page.request.get('/api/health')
          upstreams.add(response.headers()['x-upstream'])
          return [...upstreams].filter((address) => !address.includes(',')).length
        },
        { timeout: 30_000 },
      )
      .toBeGreaterThanOrEqual(2)
    await expect(other.getByText(OFFLINE)).toBeHidden({ timeout: 30_000 })
    const before = readies
    servers('stop', 'api2')
    await postUntilSaved('2台目が止まっている')
    await expect.poll(() => readies, { timeout: 30_000 }).toBeGreaterThan(before)
    await expect(other.getByText(OFFLINE)).toBeHidden()
    await expect(bodies(other)).toHaveText(['1台目が止まっている', '2台目が止まっている'])
  } finally {
    servers('up', '-d', '--wait', '--no-recreate', 'api1', 'api2')
    await context.close()
  }
})
