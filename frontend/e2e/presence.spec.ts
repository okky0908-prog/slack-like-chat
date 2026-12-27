import { expect, test, type Page } from '@playwright/test'
import { signUp } from './support/accounts.ts'
import { expectAccessibleScreen } from './support/checks.ts'
import { call, team, watchReady } from './support/team.ts'

// オンライン状態と入力中（docs/features.md F-60・F-61）。本物のサーバー2台につなぐ

const member = (page: Page, name: string) =>
  page.getByRole('list', { name: 'メンバー' }).getByRole('listitem').filter({ hasText: name })

test('AC-F60-1 AC-F60-2 AC-F60-3 つながるとオンラインになり_1つ閉じてもそのままで_すべて閉じるか通信が切れると60秒以内にオフラインになる', async ({
  page,
  browser,
}) => {
  test.setTimeout(150_000)
  const { id, token, guest, guestName, context } = await team(page, browser, 'オンラインの確認')
  const lostContext = await browser.newContext()
  try {
    // 途中で、送るものが何も届かなくなる人。切られたあとは、つなぎ直せない
    const lost = await lostContext.newPage()
    let gone = false
    await lost.routeWebSocket('**/ws', (ws) => {
      if (gone) {
        void ws.close({ code: 1012 })
        return
      }
      const server = ws.connectToServer()
      ws.onMessage((message) => {
        if (!gone) {
          server.send(message)
        }
      })
    })
    const lostName = await signUp(lost)
    await page.getByRole('link', { name: 'メンバー', exact: true }).click()
    await lost.goto(`/invite/${token}`)
    await lost.getByRole('button', { name: '参加する' }).click()

    await expect(member(page, guestName)).toContainText('オンライン')
    await expect(member(page, lostName)).toContainText('オンライン')
    await expectAccessibleScreen(page)

    const second = await context.newPage()
    const ready = watchReady(second)
    await second.goto(`/w/${id}/members`)
    await ready()
    await guest.close()
    // 1つ閉じたまま期限（30秒）を過ぎるまで見るので、先に通信が切れた人がオフラインになるのを待つ
    gone = true
    await expect(member(page, lostName)).toContainText('オフライン', { timeout: 60_000 })
    await expect(member(page, guestName)).toContainText('オンライン')

    await second.close()
    await expect(member(page, guestName)).toContainText('オフライン', { timeout: 60_000 })
  } finally {
    await context.close()
    await lostContext.close()
  }
})

test('AC-F61-1 AC-F61-4 入力中は同じ場所を開いている人だけに出て_投稿するか5秒たつと消える', async ({
  page,
  browser,
}) => {
  const { guest, guestName, context } = await team(page, browser, '入力中の確認')
  try {
    const typing = `${guestName}さんが入力中`
    const general = Number(new URL(page.url()).pathname.split('/').at(-1))
    const { post } = await call(page, 'POST', `/api/conversations/${general}/posts`, {
      clientPostId: crypto.randomUUID(),
      body: '元の投稿',
    })
    const input = guest.getByRole('textbox', { name: 'メッセージを入力' })
    await input.pressSequentially('こんにちは')
    await expect(page.getByText(typing)).toBeVisible()
    await expect(guest.getByText(/さんが入力中/)).toBeHidden()
    await expectAccessibleScreen(page)
    await input.press('Enter')
    await expect(page.getByRole('log', { name: '投稿' }).getByText('こんにちは')).toBeVisible()
    // 消えるまでの5秒より前に消える
    await expect(page.getByText(typing)).toBeHidden({ timeout: 1_000 })

    // スレッドの入力中は、スレッドだけに出る
    const url = `${new URL(page.url()).pathname}?thread=${post.id}`
    for (const p of [page, guest]) {
      const ready = watchReady(p)
      await p.goto(url)
      await ready()
    }
    await guest.getByRole('textbox', { name: '返信を入力' }).pressSequentially('返信です')
    await expect(page.getByRole('region', { name: 'スレッド' }).getByText(typing)).toBeVisible()
    await expect(page.getByText(typing)).toHaveCount(1)
    await expect(page.getByText(typing)).toBeHidden({ timeout: 8_000 })
  } finally {
    await context.close()
  }
})
