import { expect, test, type Page } from '@playwright/test'
import { openWorkspaceSettings, signUp } from './support/accounts.ts'
import { expectAccessibleScreen } from './support/checks.ts'

// S-20 の投稿の一覧と入力欄（docs/screens.md S-20）

async function createWorkspace(page: Page) {
  await signUp(page)
  await page.getByRole('button', { name: 'ワークスペースを作る' }).click()
  const dialog = page.getByRole('dialog', { name: 'ワークスペースを作る' })
  await dialog.getByLabel('名前').fill('投稿の確認')
  await dialog.getByRole('button', { name: '作る' }).click()
  await expect(page.getByRole('heading', { level: 1, name: '# general' })).toBeVisible()
}

const log = (page: Page) => page.getByRole('log', { name: '投稿' })
const bodies = (page: Page) => log(page).getByTestId('post-body')
const input = (page: Page) => page.getByRole('textbox', { name: 'メッセージを入力' })

/** 開いているチャンネルへ、API で投稿を足す（1番から順に） */
async function seed(page: Page, count: number) {
  await page.evaluate(async (total) => {
    const conversationId = location.pathname.split('/').at(-1)
    const token = /XSRF-TOKEN=([^;]+)/.exec(document.cookie)![1]
    for (let i = 1; i <= total; i++) {
      const response = await fetch(`/api/conversations/${conversationId}/posts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-XSRF-TOKEN': token },
        body: JSON.stringify({ clientPostId: crypto.randomUUID(), body: `${i}番` }),
      })
      if (response.status !== 201) {
        throw new Error(`投稿できない: ${response.status}`)
      }
    }
  }, count)
}

/** 下までの残り（px） */
const fromBottom = (page: Page) =>
  log(page).evaluate((e) => Math.round(e.scrollHeight - e.scrollTop - e.clientHeight))

test('AC-F30-1 AC-F30-3 AC-F39-4 投稿は相手の画面に再読み込みなしで届き_過去を読んでいる間は位置が動かず新着が分かる', async ({
  page,
  browser,
}) => {
  await createWorkspace(page)
  await seed(page, 40)
  await openWorkspaceSettings(page)
  const section = page.getByRole('region', { name: '招待リンク' })
  await section.getByRole('button', { name: '発行する' }).click()
  const link = new URL(await section.getByLabel('招待リンク').inputValue()).pathname
  await page.goto('/')
  await expect(bodies(page).last()).toHaveText('40番')

  const context = await browser.newContext()
  try {
    const guest = await context.newPage()
    await signUp(guest)
    await guest.goto(link)
    await guest.getByRole('button', { name: '参加する' }).click()
    await expect(bodies(guest).last()).toHaveText('40番')
    expect(await fromBottom(guest)).toBeLessThanOrEqual(1)

    // 下まで見ている人は、届いた投稿に付いていく
    await input(page).fill('1行目')
    await input(page).press('Shift+Enter')
    await input(page).pressSequentially('2行目')
    await input(page).press('Enter')
    await expect(bodies(guest).last()).toHaveText('1行目\n2行目', { useInnerText: true })
    await expect(input(page)).toHaveValue('')
    await expect(page.getByText('送信中…')).toBeHidden()
    await expect(bodies(page)).toHaveCount(41)
    await expect.poll(() => fromBottom(guest)).toBeLessThanOrEqual(1)

    // 上を見ている人は、位置が変わらず、新着が分かる
    await log(guest).hover()
    await guest.mouse.wheel(0, -600)
    await expect.poll(() => fromBottom(guest)).toBeGreaterThan(300)
    const before = await log(guest).evaluate((e) => e.scrollTop)
    await input(page).fill('新しいよ')
    await page.getByRole('button', { name: '送信' }).click()
    const newPosts = guest.getByRole('button', { name: '新しい投稿' })
    await expect(newPosts).toBeVisible()
    expect(await log(guest).evaluate((e) => e.scrollTop)).toBe(before)
    await expectAccessibleScreen(guest)
    await newPosts.click()
    await expect(bodies(guest).last()).toBeInViewport()
    await expect(newPosts).toBeHidden()
  } finally {
    await context.close()
  }
})

test('AC-F39-1 AC-F39-2 初めに最新の50件が出て_上へ進むと続きが出て_見ていた位置がずれず_最初まで抜けも重複もない', async ({
  page,
}) => {
  await createWorkspace(page)
  await seed(page, 120)
  await page.reload()
  await expect(bodies(page)).toHaveCount(50)
  await expect(bodies(page).first()).toHaveText('71番')
  await expect(bodies(page).last()).toBeInViewport()

  // 窓は動かず、一覧だけがスクロールする。入力欄はいつも見える
  expect(
    await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight),
  ).toBeLessThanOrEqual(0)
  await expect(input(page)).toBeInViewport()

  // 入力欄が伸びても、下まで見ていれば最後の投稿が見える
  await input(page).fill('長い\n'.repeat(20))
  await expect.poll(() => fromBottom(page)).toBeLessThanOrEqual(1)
  await input(page).fill('')

  // 応答を止めて、読み込む前の位置を測る
  let release = () => {}
  const held = new Promise<void>((resolve) => (release = resolve))
  await page.route('**/posts?before=*', async (route) => {
    await held
    await route.continue()
  })
  await log(page).evaluate((e) => (e.scrollTop = 100))
  await expect(page.getByText('続きを読み込んでいます…')).toBeAttached()
  const post71 = log(page).getByRole('article').filter({ hasText: '71番' })
  const top = (await post71.boundingBox())!.y
  release()
  await expect(bodies(page)).toHaveCount(100)
  expect(Math.abs((await post71.boundingBox())!.y - top)).toBeLessThanOrEqual(1)

  await log(page).evaluate((e) => (e.scrollTop = 0))
  await expect(bodies(page)).toHaveCount(120)
  await log(page).evaluate((e) => (e.scrollTop = 0))
  await expect(page.getByText('# general の始まりです')).toBeInViewport()
  expect(await bodies(page).allTextContents()).toEqual(
    Array.from({ length: 120 }, (_, i) => `${i + 1}番`),
  )
})

test('AC-F30-4 送信に失敗した投稿は残って送り直せ_サーバーに届いていた投稿を送り直しても1件だけになる', async ({
  page,
}) => {
  await createWorkspace(page)

  // サーバーには届いたが、応答が返らなかった
  await page.route('**/api/conversations/*/posts', async (route) => {
    if (route.request().method() === 'POST') {
      await route.fetch()
      await route.abort()
    } else {
      await route.continue()
    }
  })
  await input(page).fill('届いたかな')
  await input(page).press('Enter')
  await expect(page.getByText('送信できませんでした')).toBeVisible()
  await expectAccessibleScreen(page)

  await page.unroute('**/api/conversations/*/posts')
  await page.getByRole('button', { name: '送り直す' }).click()
  await expect(page.getByText('送信できませんでした')).toBeHidden()
  await expect(page.getByText('送信中…')).toBeHidden()
  await expect(bodies(page)).toHaveText(['届いたかな'])
  await page.reload()
  await expect(bodies(page)).toHaveText(['届いたかな'])
})
