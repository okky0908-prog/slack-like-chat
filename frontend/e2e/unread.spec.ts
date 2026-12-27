import { expect, test, type Page } from '@playwright/test'
import { expectAccessibleScreen } from './support/checks.ts'
import { call, team, watchReady } from './support/team.ts'

// 未読と既読（docs/screens.md 3.1・S-20、docs/features.md F-50・F-52）

// 投稿は完全一致で探す。時刻の「分」が3で終わると、続く「1番の投稿」と合わせて「31番の投稿」に見えるため
const log = (page: Page) => page.getByRole('log', { name: '投稿' })
const line = (page: Page) => log(page).getByRole('separator', { name: 'ここから未読' })
const channels = (page: Page) => page.getByRole('list', { name: 'チャンネル' })
const read = (page: Page) => channels(page).getByRole('link', { name: '# general', exact: true })
const unread = (page: Page) =>
  channels(page).getByRole('link', { name: /^# general\s*（未読あり）$/ })

function posted(page: Page, conversationId: number, body: string) {
  return call(page, 'POST', `/api/conversations/${conversationId}/posts`, {
    clientPostId: crypto.randomUUID(),
    body,
  })
}

test('AC-F50-1 AC-F52-1 AC-F52-2 AC-F52-3 AC-F52-4 未読が別の端末にも出て_最後まで読むと両方で消え_ここから未読に戻せる', async ({
  page,
  browser,
}) => {
  const { id, path, guest, guestId, context } = await team(page, browser, '未読の確認')
  const general = Number(new URL(page.url()).pathname.split('/').at(-1))
  // 同じ人の、別の端末
  const otherContext = await browser.newContext({ storageState: await context.storageState() })
  try {
    const other = await otherContext.newPage()
    const otherReady = watchReady(other)
    await guest.goto(`/w/${id}/members`)
    await other.goto(`/w/${id}/members`)
    await otherReady()
    await expect(read(guest)).toBeVisible()
    await expect(read(other)).toBeVisible()

    for (let i = 1; i <= 30; i++) {
      await posted(page, general, `${i}番の投稿`)
    }
    const dm = await call(page, 'POST', `${path}/dms`, { userId: guestId })
    await posted(page, dm.conversationId, 'DM です')
    for (const on of [guest, other]) {
      await expect(unread(on)).toBeVisible()
      await expect(on.getByRole('link', { name: /未読 1件$/ })).toBeVisible()
      await expect(on).toHaveTitle(/^\(1\) メンバー/)
    }
    await expectAccessibleScreen(guest)

    // 未読の始まりから出る。下を読むまでは、未読のまま
    await unread(guest).click()
    await expect(line(guest)).toBeInViewport()
    await expect(log(guest).getByText('1番の投稿', { exact: true })).toBeInViewport()
    await expect(log(guest).getByText('30番の投稿', { exact: true })).not.toBeInViewport()
    await expect(unread(guest)).toBeVisible()
    await expectAccessibleScreen(guest)

    await log(guest).evaluate((e) => e.scrollTo(0, e.scrollHeight))
    await expect(read(guest)).toBeVisible()
    await expect(read(other)).toBeVisible()
    await expect(line(guest)).toBeAttached()

    // 下まで見ている間に届いた投稿は、そのまま既読になる
    await posted(page, general, '31番の投稿')
    await expect(log(guest).getByText('31番の投稿', { exact: true })).toBeInViewport()
    const position = async () =>
      (await call(guest, 'GET', `/api/conversations/${general}/posts`)).firstUnreadSeq
    await expect.poll(position).toBeNull()

    const chosen = log(guest)
      .getByRole('article')
      .filter({ has: guest.getByText('30番の投稿', { exact: true }) })
    await chosen.hover()
    await chosen.getByRole('button', { name: 'ここから未読にする' }).click()
    await expect(unread(guest)).toBeVisible()
    await expect(unread(other)).toBeVisible()
    await expect(line(guest)).toBeInViewport()
    // 開き直すまで、届いた投稿を見ていても既読にならない
    await posted(page, general, '32番の投稿')
    await expect(log(guest).getByText('32番の投稿', { exact: true })).toBeInViewport()
    await expect(unread(guest)).toBeVisible()

    await guest.reload()
    await expect(line(guest)).toBeInViewport()
    await expect(read(guest)).toBeVisible()
    await expect(read(other)).toBeVisible()
  } finally {
    await otherContext.close()
    await context.close()
  }
})

test('AC-F13-2 開いていないワークスペースに投稿が届くと_切替の一覧に印が付き_読むと消える', async ({
  page,
  browser,
}) => {
  const { id, guest, context } = await team(page, browser, '届く側')
  try {
    const general = Number(new URL(page.url()).pathname.split('/').at(-1))
    const own = await call(guest, 'POST', '/api/workspaces', { name: '開いている側' })
    const ready = watchReady(guest)
    await guest.goto(`/w/${own.id}`)
    await ready()
    await posted(page, general, '届いた投稿')

    const switcher = guest.getByRole('button', { name: /ワークスペースの切替/ })
    await switcher.click()
    const list = guest.getByRole('list', { name: 'ワークスペース' })
    await expect(list.getByRole('link', { name: '開いている側', exact: true })).toBeVisible()
    await expectAccessibleScreen(guest)
    await list.getByRole('link', { name: /^届く側.*（未読あり）$/ }).click()

    await expect(guest).toHaveURL(new RegExp(`/w/${id}/`))
    await expect(line(guest)).toBeVisible()
    await expect(read(guest)).toBeVisible()
    await switcher.click()
    await list.getByRole('link', { name: '開いている側', exact: true }).click()
    await expect(guest).toHaveURL(new RegExp(`/w/${own.id}/`))
    await switcher.click()
    await expect(list.getByRole('link', { name: '届く側', exact: true })).toBeVisible()
  } finally {
    await context.close()
  }
})
