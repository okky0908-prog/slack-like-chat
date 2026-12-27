import { expect, test, type Page } from '@playwright/test'
import { expectAccessibleScreen } from './support/checks.ts'
import { call, team } from './support/team.ts'

// 相手の既読（docs/features.md F-62）と、2人の会話の全体（docs/screens.md 5章 UC-03）

const input = (page: Page) => page.getByRole('textbox', { name: 'メッセージを入力' })
const post = (page: Page, body: string, list = '投稿') =>
  page.getByRole('log', { name: list }).getByRole('article').filter({ hasText: body })

test('UC-03 AC-F62-1 AC-F62-2 AC-F62-5 AC-F62-6 作ったチャンネルに相手が参加し_入力中と既読が見え_返信の既読はスレッドを開くと付く', async ({
  page,
  browser,
}) => {
  const { guest, guestName, context } = await team(page, browser, '2人の会話')
  try {
    // A が作り、B が探して参加する
    await page.getByRole('button', { name: 'チャンネルを作る' }).click()
    const dialog = page.getByRole('dialog', { name: 'チャンネルを作る' })
    await dialog.getByLabel('名前').fill('talk')
    await dialog.getByRole('button', { name: '作る' }).click()
    await expect(page.getByRole('heading', { level: 1, name: '# talk' })).toBeVisible()
    const talk = Number(new URL(page.url()).pathname.split('/').at(-1))
    // 画面で打つと、次の入力中の知らせが間引かれる（3秒に1回まで）
    await call(page, 'POST', `/api/conversations/${talk}/posts`, {
      clientPostId: crypto.randomUUID(),
      body: '参加する前の投稿',
    })
    await guest.getByRole('link', { name: 'チャンネルを探す' }).click()
    await guest.getByRole('button', { name: 'talk に参加する' }).click()
    await expect(input(guest)).toBeVisible()

    await input(page).pressSequentially('見えますか')
    await expect(guest.getByText(/さんが入力中$/)).toBeVisible()
    await input(page).press('Enter')
    await expect(post(guest, '見えますか')).toBeVisible()

    // B の画面に出ると、A にだけ既読が付く。参加する前の投稿には付かない
    const readers = post(page, '見えますか').getByRole('button', { name: '既読 1' })
    await expect(readers).toBeVisible()
    await expect(post(page, '参加する前の投稿')).not.toContainText('既読')
    await expect(guest.getByRole('log', { name: '投稿' })).not.toContainText('既読')
    await readers.click()
    const people = page.getByRole('dialog', { name: '既読の人' })
    await expect(people.getByTestId('person-name')).toHaveText([guestName])
    await expectAccessibleScreen(page)
    await people.getByRole('button', { name: '閉じる' }).click()

    // 返信は、スレッドを開くまで付かない
    const root = Number(await post(page, '見えますか').getAttribute('data-post-id'))
    await call(page, 'POST', `/api/conversations/${talk}/posts`, {
      clientPostId: crypto.randomUUID(),
      parentId: root,
      body: '返信です',
    })
    await post(page, '見えますか').getByRole('button', { name: '返信 1件' }).click()
    await expect(post(page, '返信です', '返信')).toBeVisible()
    await expect(post(guest, '見えますか').getByRole('button', { name: '返信 1件' })).toBeVisible()
    await expect(post(page, '返信です', '返信')).not.toContainText('既読')
    await post(guest, '見えますか').getByRole('button', { name: '返信 1件' }).click()
    await expect(
      post(page, '返信です', '返信').getByRole('button', { name: '既読 1' }),
    ).toBeVisible()

    // 相手が「ここから未読にする」を選んでも消えない
    const saved = guest.waitForResponse((r) => r.url().endsWith('/unread-from'))
    await post(guest, '見えますか').first().hover()
    await post(guest, '見えますか')
      .first()
      .getByRole('button', { name: 'ここから未読にする' })
      .click()
    expect((await saved).status()).toBe(200)
    await page.reload()
    await expect(
      post(page, '見えますか').first().getByRole('button', { name: '既読 1' }),
    ).toBeVisible()
  } finally {
    await context.close()
  }
})
