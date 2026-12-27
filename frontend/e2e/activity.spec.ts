import { expect, test, type Page } from '@playwright/test'
import { expectAccessibleScreen } from './support/checks.ts'
import { call, team, watchReady } from './support/team.ts'

// メンションと返信の通知、一覧、ミュート（docs/features.md F-51・F-53〜F-55）

const channels = (page: Page) => page.getByRole('list', { name: 'チャンネル', exact: true })
const activity = (page: Page) =>
  page.getByRole('navigation', { name: 'サイドバー' }).getByRole('link', {
    name: /メンションと返信/,
  })
const listed = (page: Page) => page.getByRole('list', { name: 'メンションと返信' })

async function posted(page: Page, conversationId: number, body: string, parentId?: number) {
  const { post } = await call(page, 'POST', `/api/conversations/${conversationId}/posts`, {
    clientPostId: crypto.randomUUID(),
    parentId,
    body,
  })
  return post.id as number
}

test('UC-07 AC-F51-1 AC-F51-2 AC-F53-1 AC-F54-1 メンションと返信が再読み込みなしで数に出て_一覧から開いて読むと減る', async ({
  page,
  browser,
}) => {
  const { id, guest, guestName, context } = await team(page, browser, '通知の確認')
  try {
    const general = Number(new URL(page.url()).pathname.split('/').at(-1))
    const ready = watchReady(guest)
    await guest.goto(`/w/${id}/members`)
    await ready()
    await expect(channels(guest).getByRole('link', { name: '# general' })).toBeVisible()

    const root = await posted(page, general, `@${guestName} 確認をお願いします`)
    await expect(channels(guest).getByRole('link', { name: /メンション 1件$/ })).toBeVisible()
    await expect(activity(guest)).toHaveAccessibleName(/未読 1件$/)
    await expect(guest).toHaveTitle(/^\(1\) /)

    await activity(guest).click()
    await expect(
      listed(guest).getByRole('link', { name: /未読.*メンション・# general/ }),
    ).toBeVisible()
    await expectAccessibleScreen(guest)
    await listed(guest).getByRole('link').click()
    await expect(guest).toHaveURL(new RegExp(`post=${root}`))
    // 読むと、出ていたところすべてで減る
    await expect(activity(guest)).not.toHaveAccessibleName(/未読/)
    await expect(
      channels(guest).getByRole('link', { name: '# general', exact: true }),
    ).toBeVisible()
    await expect(guest).toHaveTitle(/^# general/)

    // 返信すると、そのあとの返信を知らせる。一覧を開いていれば、そのまま足される
    await posted(guest, general, '見ました', root)
    await activity(guest).click()
    await expect(listed(guest).getByRole('link')).toHaveCount(1)
    const reply = await posted(page, general, 'ありがとうございます', root)
    await expect(activity(guest)).toHaveAccessibleName(/未読 1件$/)
    await listed(guest)
      .getByRole('link', { name: /未読.*返信・# general/ })
      .click()
    await expect(guest).toHaveURL(new RegExp(`thread=${root}&post=${reply}`))
    await expect(
      guest.getByRole('log', { name: '返信' }).getByText('ありがとうございます'),
    ).toBeInViewport()
    await expect(activity(guest)).not.toHaveAccessibleName(/未読/)
  } finally {
    await context.close()
  }
})

test('UC-12 AC-F55-1 AC-F55-2 AC-F55-3 ミュートは別の端末にも効き_未読の印は出ず_メンションだけを知らせる', async ({
  page,
  browser,
}) => {
  const { id, guest, guestName, context } = await team(page, browser, 'ミュートの確認')
  const otherContext = await browser.newContext({ storageState: await context.storageState() })
  try {
    const general = Number(new URL(page.url()).pathname.split('/').at(-1))
    const other = await otherContext.newPage()
    const ready = watchReady(other)
    await other.goto(`/w/${id}/members`)
    await ready()
    await expect(channels(other).getByRole('link', { name: '# general' })).toBeVisible()

    await guest.getByRole('button', { name: /# general/ }).click()
    const dialog = guest.getByRole('dialog', { name: 'チャンネルの詳細' })
    await dialog.getByRole('button', { name: 'ミュートする' }).click()
    await expect(dialog.getByRole('button', { name: 'ミュートを解除する' })).toBeVisible()
    await expectAccessibleScreen(guest)
    await expect(channels(other).getByRole('link', { name: /ミュート中/ })).toBeVisible()

    // ふつうの投稿の次のメンションが出たとき、前の投稿も届いている
    await posted(page, general, 'ふつうの投稿')
    await posted(page, general, `@${guestName} これは見てください`)
    const muted = channels(other).getByRole('link', { name: /# general/ })
    await expect(muted).toHaveAccessibleName(/^# general\s*（ミュート中）\s*メンション 1件$/)
    await expect(activity(other)).toHaveAccessibleName(/未読 1件$/)
    await expectAccessibleScreen(other)
  } finally {
    await otherContext.close()
    await context.close()
  }
})
