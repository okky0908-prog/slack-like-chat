import { expect, test, type Page } from '@playwright/test'
import { expectNoWorkspace, openFromMeMenu, PASSWORD, signUp } from './support/accounts.ts'
import { expectAccessibleScreen } from './support/checks.ts'

// 画面の WebSocket（docs/api.md 4章）。本物のサーバーにつなぐ

const OFFLINE = 'つながっていません。つなぎ直しています'

/** ready が届くまで待つ関数を返す。開く前に呼ぶ */
function watchReady(page: Page) {
  let ready = 0
  page.on('websocket', (socket) =>
    socket.on('framereceived', ({ payload }) => {
      if (String(payload).includes('"type":"ready"')) {
        ready += 1
      }
    }),
  )
  return (times: number) =>
    expect.poll(() => ready, { timeout: 15_000 }).toBeGreaterThanOrEqual(times)
}

test('AC-F40-4 切れている間は帯が出て_つながると消える', async ({ page }) => {
  let blocked = false
  const drops: (() => Promise<void>)[] = []
  let readies = 0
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
      ws.send(message)
    })
    drops.push(async () => {
      await server.close()
      await ws.close({ code: 1012 })
    })
  })
  await signUp(page)
  await expect.poll(() => readies).toBeGreaterThanOrEqual(1)
  await expect(page.getByText(OFFLINE)).toBeHidden()

  blocked = true
  const before = readies
  await Promise.all(drops.map((drop) => drop()))
  await expect(page.getByText(OFFLINE)).toBeVisible()
  await expectAccessibleScreen(page)

  blocked = false
  await expect.poll(() => readies, { timeout: 15_000 }).toBeGreaterThan(before)
  await expect(page.getByText(OFFLINE)).toBeHidden()
})

test('AC-F04-2 パスワードを変えると_ほかのブラウザは操作しなくても1秒以内にログインの画面へ移り_変えたブラウザは使い続けられる', async ({
  page,
  browser,
}) => {
  const mineReady = watchReady(page)
  const username = await signUp(page)
  await mineReady(1)
  const context = await browser.newContext()
  try {
    const other = await context.newPage()
    const otherReady = watchReady(other)
    await other.goto('/login')
    await other.getByLabel('ユーザーID').fill(username)
    await other.getByLabel('パスワード', { exact: true }).fill(PASSWORD)
    await other.getByRole('button', { name: 'ログイン', exact: true }).click()
    await expectNoWorkspace(other)
    await otherReady(1)

    await openFromMeMenu(page, 'アカウントの設定')
    const form = page.getByRole('region', { name: 'パスワードの変更' })
    await form.getByLabel('今のパスワード', { exact: true }).fill(PASSWORD)
    await form.getByLabel('新しいパスワード', { exact: true }).fill('another horse')
    const changed = page.waitForResponse((r) => r.url().endsWith('/api/me/password'))
    await form.getByRole('button', { name: 'パスワードを変える' }).click()
    expect((await changed).status()).toBe(204)

    await expect(other.getByText(/もう一度ログインしてください/)).toBeVisible({ timeout: 1_000 })
    await expect(page.getByRole('heading', { level: 1, name: 'アカウントの設定' })).toBeVisible()
    await expect(page.getByText(OFFLINE)).toBeHidden()
  } finally {
    await context.close()
  }
})

test('AC-F02-3 ログアウトすると_同じブラウザの別のタブも1秒以内にログインの画面へ移る。自分のタブには切れた案内を出さない', async ({
  page,
}) => {
  await signUp(page)
  const tab = await page.context().newPage()
  const tabReady = watchReady(tab)
  await tab.goto('/')
  await expectNoWorkspace(tab)
  await tabReady(1)

  const done = page.waitForResponse((r) => r.url().endsWith('/api/auth/logout'))
  await page.getByRole('button', { name: /自分のメニュー/ }).click()
  await page.getByRole('button', { name: 'ログアウト' }).click()
  expect((await done).status()).toBe(204)

  await expect(tab.getByText(/もう一度ログインしてください/)).toBeVisible({ timeout: 1_000 })
  await expect(page.getByRole('heading', { level: 1, name: 'ログイン' })).toBeVisible()
  await expect(page.getByText(/もう一度ログインしてください/)).toBeHidden()
})
