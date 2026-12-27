import { expect, test, type Page } from '@playwright/test'
import { expectAccessibleScreen } from './support/checks.ts'
import { call, team } from './support/team.ts'

// 絵文字リアクション（docs/screens.md 3.2・D-07、docs/features.md F-36）

const list = (page: Page) => page.getByRole('log', { name: '投稿' })

test('AC-F36-1 AC-F36-2 AC-F36-3 付ける・外すと相手の画面の数も変わり_同時に付けても数が合い_付けた人の名前を見られる', async ({
  page,
  browser,
}) => {
  const { guest, guestName, context } = await team(page, browser, 'リアクションの確認')
  try {
    // 一覧がスクロールする長さにして、一番下の投稿で確かめる
    const conversationId = new URL(page.url()).pathname.split('/').at(-1)
    for (let i = 1; i <= 25; i++) {
      await call(page, 'POST', `/api/conversations/${conversationId}/posts`, {
        clientPostId: crypto.randomUUID(),
        body: `${i}番の投稿`,
      })
    }
    const last = (on: Page) => list(on).getByRole('article').last()
    const heart = (on: Page, count: number) =>
      last(on).getByRole('button', { name: `❤️ ${count}人` })
    await expect(last(guest)).toContainText('25番の投稿')

    // 候補は、一番下の投稿で開いても見える
    await last(guest).hover()
    await last(guest).getByRole('button', { name: 'リアクション' }).click()
    const picker = last(guest).getByRole('group', { name: 'リアクションを選ぶ' })
    await expect(picker).toBeInViewport({ ratio: 1 })
    await expectAccessibleScreen(guest)
    await picker.getByRole('button', { name: '❤️' }).click()
    await expect(heart(guest, 1)).toHaveAttribute('aria-pressed', 'true')
    await expect(heart(page, 1)).toHaveAttribute('aria-pressed', 'false')

    // 続けて押しても、二重にならない
    await heart(page, 1).dblclick()
    await expect(heart(guest, 2)).toBeVisible()

    // 2人が同時に、同じ絵文字を付ける
    await Promise.all(
      [page, guest].map(async (on) => {
        await last(on).hover()
        await last(on).getByRole('button', { name: 'リアクション' }).click()
        await last(on).getByRole('group').getByRole('button', { name: '🎉' }).click()
      }),
    )
    for (const on of [page, guest]) {
      await expect(last(on).getByRole('button', { name: '🎉 2人' })).toBeVisible()
    }

    await last(page).getByRole('button', { name: '付けた人' }).click()
    const dialog = page.getByRole('dialog', { name: 'リアクションした人' })
    await expect(dialog.getByRole('list', { name: '❤️ 2人' })).toContainText(guestName)
    await expectAccessibleScreen(page)
    await dialog.getByRole('button', { name: '閉じる' }).click()

    // 外すと、相手の画面でも減る
    await heart(guest, 2).click()
    await expect(heart(page, 1)).toHaveAttribute('aria-pressed', 'true')
  } finally {
    await context.close()
  }
})
