import { expect, test, type Page } from '@playwright/test'
import { expectAccessibleScreen } from './support/checks.ts'
import { call, team } from './support/team.ts'

// スレッド（docs/screens.md S-20、docs/features.md F-33）

const main = (page: Page) => page.getByRole('log', { name: '投稿' })
const panel = (page: Page) => page.getByRole('region', { name: 'スレッド' })
const replies = (page: Page) => page.getByRole('log', { name: '返信' })
const input = (page: Page) => page.getByRole('textbox', { name: 'メッセージを入力' })
const replyInput = (page: Page) => page.getByRole('textbox', { name: '返信を入力' })

/** 開いているチャンネルへ、API で投稿か返信をする */
async function post(page: Page, body: string, parentId: number | null = null) {
  const conversationId = new URL(page.url()).pathname.split('/').at(-1)
  const sent = { clientPostId: crypto.randomUUID(), body, parentId }
  const result = await call(page, 'POST', `/api/conversations/${conversationId}/posts`, sent)
  return result.post.id as number
}

test('AC-F33-1 AC-F33-2 AC-F33-3 AC-F33-4 AC-F32-3 返信は開いている人に届いて数が変わり_元の投稿を消すと読むだけになり_最後の返信が消えると一覧からも消える', async ({
  page,
  browser,
}) => {
  const { guest, context } = await team(page, browser, 'スレッドの確認')
  try {
    await input(page).fill('案を出しました')
    await input(page).press('Enter')
    await expect(main(guest).getByText('案を出しました')).toBeVisible()

    // B が返信すると、A の本体では返信の数だけが変わる
    await main(guest).getByRole('article').hover()
    await main(guest).getByRole('button', { name: '返信する' }).click()
    await expect(replyInput(guest)).toBeFocused()
    await replyInput(guest).fill('いいですね')
    await replyInput(guest).press('Enter')
    await expect(replies(guest).getByText('いいですね')).toBeVisible()
    await main(page).getByRole('button', { name: '返信 1件' }).click()
    await expect(replies(page).getByText('いいですね')).toBeVisible()
    await expect(main(page).getByTestId('post-body')).toHaveText(['案を出しました'])

    // 開いているスレッドにも届く
    await replyInput(page).fill('進めます')
    await replyInput(page).press('Enter')
    await expect(replies(guest).getByTestId('post-body')).toHaveText([
      '案を出しました',
      'いいですね',
      '進めます',
    ])
    await expect(main(guest).getByRole('button', { name: '返信 2件' })).toBeVisible()
    await expectAccessibleScreen(guest)

    // 返信を消すと、数が減る
    const last = replies(page).getByRole('article').last()
    await last.hover()
    await last.getByRole('button', { name: '削除' }).click()
    await page.getByRole('dialog').getByRole('button', { name: '削除する' }).click()
    await expect(replies(guest).getByText('進めます')).toBeHidden()
    await expect(main(guest).getByRole('button', { name: '返信 1件' })).toBeVisible()

    // 元の投稿を消すと、返信は読めるが、書けない
    await main(page).getByRole('article').hover()
    await main(page).getByRole('button', { name: '削除' }).click()
    await page.getByRole('dialog').getByRole('button', { name: '削除する' }).click()
    await expect(panel(guest).getByText('元の投稿が削除されたため、返信できません')).toBeVisible()
    await expect(replyInput(guest)).toBeHidden()
    await expect(replies(guest).getByText('いいですね')).toBeVisible()
    await expect(main(guest).getByText('この投稿は削除されました')).toBeVisible()
    await expectAccessibleScreen(guest)

    // 最後の返信が消えると、一覧からも消える
    const mine = replies(guest).getByRole('article').last()
    await mine.hover()
    await mine.getByRole('button', { name: '削除' }).click()
    await guest.getByRole('dialog').getByRole('button', { name: '削除する' }).click()
    await expect(main(page).getByText('この投稿は削除されました')).toBeHidden()
    await expect(main(page).getByRole('article')).toHaveCount(0)
  } finally {
    await context.close()
  }
})

test('AC-F39-1 AC-F39-2 返信の続きを読んでも位置がずれず_狭い画面では全面に出て_閉じると本体の元の位置へ戻る', async ({
  page,
  browser,
}) => {
  const { context } = await team(page, browser, 'スレッドの続き')
  try {
    const root = await post(page, '元の投稿')
    for (let i = 1; i <= 60; i++) {
      await post(page, `返信${i}番`, root)
    }
    for (let i = 1; i <= 30; i++) {
      await post(page, `本体${i}番`)
    }
    const open = main(page).getByRole('button', { name: '返信 60件' })
    await open.click()
    await expect(replies(page).getByText('返信60番')).toBeInViewport()

    // 上へ進むと、元の投稿と見ていた返信の間に続きが足されるが、見ていた返信は動かない
    const list = replies(page)
    const seen = list.getByText('返信11番', { exact: true })
    await list.evaluate((e) => {
      const target = [...e.querySelectorAll('[data-testid=post-body]')].find(
        (b) => b.textContent === '返信11番',
      )!
      e.scrollTop += target.getBoundingClientRect().top - e.getBoundingClientRect().top - 100
    })
    const before = (await seen.boundingBox())!.y
    await expect(list.getByText('返信1番', { exact: true })).toBeAttached()
    expect(Math.abs((await seen.boundingBox())!.y - before)).toBeLessThanOrEqual(1)
    await expect(list.getByTestId('post-body')).toHaveCount(61)

    // 広い画面では横に並び、中くらいの画面では本体の上に重なる
    const width = async () => (await main(page).boundingBox())!.width
    const besideWidth = await width()
    await page.setViewportSize({ width: 1000, height: 700 })
    await expect.poll(width).toBeGreaterThan(besideWidth)
    await expect(panel(page)).toBeInViewport({ ratio: 1 })

    // 狭い画面では全面に出て、隠れた本体は選べない
    await page.setViewportSize({ width: 400, height: 700 })
    await expect(main(page)).toBeHidden()
    expect((await panel(page).boundingBox())!.width).toBe(400)
    await page.getByRole('button', { name: 'スレッドを閉じる' }).click()
    await expect(open).toBeFocused()

    // 閉じても、本体の見ていた位置は変わらない
    const body = main(page)
    await body.evaluate((e) => (e.scrollTop = 300))
    await expect.poll(() => body.evaluate((e) => e.scrollTop)).toBe(300)
    await page.goBack()
    await expect(panel(page)).toBeVisible()
    await page.goForward()
    await expect(panel(page)).toBeHidden()
    expect(await body.evaluate((e) => e.scrollTop)).toBe(300)
  } finally {
    await context.close()
  }
})
