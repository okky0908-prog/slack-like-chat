import { expect, type Browser, type Page } from '@playwright/test'
import { signUp } from './accounts.ts'

const heading = (page: Page, name: string) => page.getByRole('heading', { level: 1, name })

/** 開いている画面のログインで、API を呼ぶ */
export async function call(page: Page, method: string, path: string, body?: unknown) {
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
export function watchReady(page: Page) {
  let ready = false
  page.on('websocket', (socket) =>
    socket.on('framereceived', ({ payload }) => {
      ready ||= String(payload).includes('"type":"ready"')
    }),
  )
  return () => expect.poll(() => ready, { timeout: 15_000 }).toBe(true)
}

/** オーナーとメンバー。どちらも #general を開いていて、つながっている */
export async function team(page: Page, browser: Browser, name: string) {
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
