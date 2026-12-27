import { expect, test, type Locator, type Page } from '@playwright/test'
import { expectAccessibleScreen } from './support/checks.ts'
import { call, team } from './support/team.ts'

// 検索と、投稿の場所を開くこと（docs/screens.md S-25・S-20、docs/features.md F-38・F-39・F-43）

const main = (page: Page) => page.getByRole('log', { name: '投稿' })
const replies = (page: Page) => page.getByRole('log', { name: '返信' })
const results = (page: Page) => page.getByRole('list', { name: '検索の結果' })
const words = (page: Page) => page.getByRole('searchbox', { name: '探す言葉' })

/** 開いているチャンネルへ、API で投稿か返信をする */
async function post(page: Page, conversationId: string, body: string, parentId?: number) {
  const sent = { clientPostId: crypto.randomUUID(), body, parentId }
  const result = await call(page, 'POST', `/api/conversations/${conversationId}/posts`, sent)
  return result.post.id as number
}

/** 一覧の枠の真ん中と、投稿の真ん中のずれ（px） */
async function offCenter(list: Locator, item: Locator) {
  const [frame, target] = [(await list.boundingBox())!, (await item.boundingBox())!]
  return Math.abs(frame.y + frame.height / 2 - (target.y + target.height / 2))
}

test('UC-09 AC-F38-1 AC-F38-4 AC-F38-5 AC-F39-3 AC-F39-4 AC-F43-1 過去の投稿を探して絞り込み_その場所を開いて_上にも下にも読み進める', async ({
  page,
  browser,
}) => {
  const { guest, context } = await team(page, browser, '検索の確認')
  try {
    const id = new URL(page.url()).pathname.split('/').at(-1)!
    for (let i = 1; i <= 130; i++) {
      await post(i % 5 === 0 ? guest : page, id, i === 60 ? '探している見積もり' : `投稿${i}番`)
    }

    // 語の途中の2文字で見つかる。21件目からも続けて読める
    await guest.getByRole('link', { name: '検索' }).click()
    await expect(guest.getByRole('heading', { level: 1, name: '検索' })).toBeFocused()
    await words(guest).fill('稿1')
    await words(guest).press('Enter')
    await expect(results(guest).getByRole('listitem')).toHaveCount(20)
    await guest.getByRole('button', { name: 'もっと見る' }).click()
    await expect(results(guest).getByRole('listitem')).toHaveCount(40)
    await expectAccessibleScreen(guest)

    // 言葉がなくても、人で絞り込める
    await words(guest).fill('')
    const author = guest.getByRole('combobox', { name: '投稿した人' })
    await author.selectOption({ index: 2 })
    await guest.getByRole('button', { name: '検索', exact: true }).click()
    await expect(guest.getByRole('status')).toHaveText(/^(26|104)件$/)

    await author.selectOption('だれでも')
    await words(guest).fill('見積')
    await words(guest).press('Enter')
    await expect(guest.getByRole('status')).toHaveText('1件')
    await results(guest).getByRole('link').click()

    // 真ん中に出て、目立つ
    const target = main(guest).locator('[data-highlight]')
    await expect(target).toContainText('探している見積もり')
    await expect.poll(() => offCenter(main(guest), target)).toBeLessThanOrEqual(2)
    await expectAccessibleScreen(guest)

    // 下へ読み進めても、見ていた投稿は動かず、最新まで抜けも重複もない
    const list = main(guest)
    const bodies = list.getByTestId('post-body')
    const firstShown = await bodies.count()
    await list.evaluate((e) => (e.scrollTop = e.scrollHeight - e.clientHeight - 150))
    const seen = list.getByText('投稿84番', { exact: true })
    const before = (await seen.boundingBox())!.y
    await expect.poll(() => bodies.count()).toBeGreaterThan(firstShown)
    expect(Math.abs((await seen.boundingBox())!.y - before)).toBeLessThanOrEqual(1)

    // 読んでいる間に届いても、位置は動かず、新着が分かる。押すと最新へ移る
    await post(page, id, '新しく届いた投稿')
    await expect(guest.getByRole('button', { name: '新しい投稿' })).toBeVisible()
    expect(Math.abs((await seen.boundingBox())!.y - before)).toBeLessThanOrEqual(1)
    await guest.getByRole('button', { name: '新しい投稿' }).click()
    await expect(list.getByText('新しく届いた投稿')).toBeInViewport()
    await expect(guest.getByRole('button', { name: /(新しい|最新の)投稿/ })).toBeHidden()

    // 戻ると、同じ条件の結果が出る。再読み込みでも、同じ場所が開く
    await guest.goBack()
    await expect(results(guest).getByRole('listitem')).toHaveCount(1)
    await results(guest).getByRole('link').click()
    await guest.reload()
    await expect.poll(() => offCenter(list, target)).toBeLessThanOrEqual(2)
    // 上へも読み進められ、最初まで続く
    await expect
      .poll(async () => {
        await list.evaluate((e) => (e.scrollTop = 0))
        return bodies.first().textContent()
      })
      .toBe('投稿1番')
    const shown = await bodies.allTextContents()
    expect(new Set(shown).size).toBe(shown.length)
  } finally {
    await context.close()
  }
})

test('AC-F38-4 返信の結果を選ぶと_スレッドのその場所が開き_消えた投稿の URL ではその旨が出る', async ({
  page,
  browser,
}) => {
  const { guest, context } = await team(page, browser, '返信の検索')
  try {
    const id = new URL(page.url()).pathname.split('/').at(-1)!
    const root = await post(page, id, '元の投稿')
    for (let i = 1; i <= 60; i++) {
      await post(page, id, i === 20 ? '探している返信' : `返信${i}番`, root)
    }
    await guest.getByRole('link', { name: '検索' }).click()
    await words(guest).fill('探している')
    await words(guest).press('Enter')
    await results(guest).getByRole('link').click()

    const target = replies(guest).locator('[data-highlight]')
    await expect(target).toContainText('探している返信')
    await expect.poll(() => offCenter(replies(guest), target)).toBeLessThanOrEqual(2)
    await expect(guest.getByRole('button', { name: '最新の返信' })).toBeVisible()
    await expectAccessibleScreen(guest)

    await call(page, 'DELETE', `/api/posts/${root}`)
    await guest.goto(`${new URL(guest.url()).pathname}?post=${root}`)
    await expect(guest.getByRole('alert')).toHaveText('この投稿はもうありません')
  } finally {
    await context.close()
  }
})
