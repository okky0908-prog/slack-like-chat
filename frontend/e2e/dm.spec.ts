import { expect, test, type Page } from '@playwright/test'
import { openWorkspaceSettings, signUp } from './support/accounts.ts'
import { expectAccessibleScreen } from './support/checks.ts'

// S-21 DM と D-08 人の紹介（docs/screens.md、docs/features.md F-31）

const bodies = (page: Page) => page.getByRole('log', { name: '投稿' }).getByTestId('post-body')
const input = (page: Page) => page.getByRole('textbox', { name: 'メッセージを入力' })
const dmList = (page: Page) => page.getByRole('list', { name: 'ダイレクトメッセージ' })

test('UC-05 AC-F14-3 AC-F31-1 AC-F31-4 メンバー一覧から DM を始めると_相手の一覧に再読み込みなしで出て_相手がいなくなると送れない理由が出る', async ({
  page,
  browser,
}) => {
  const owner = await signUp(page)
  await page.getByRole('button', { name: 'ワークスペースを作る' }).click()
  const creating = page.getByRole('dialog', { name: 'ワークスペースを作る' })
  await creating.getByLabel('名前').fill('DM の確認')
  await creating.getByRole('button', { name: '作る' }).click()
  await openWorkspaceSettings(page)
  const section = page.getByRole('region', { name: '招待リンク' })
  await section.getByRole('button', { name: '発行する' }).click()
  const link = new URL(await section.getByLabel('招待リンク').inputValue()).pathname

  const context = await browser.newContext()
  try {
    const guestPage = await context.newPage()
    const guest = await signUp(guestPage)
    await guestPage.goto(link)
    await guestPage.getByRole('button', { name: '参加する' }).click()
    await expect(input(guestPage)).toBeVisible()
    await expect(guestPage.getByRole('link', { name: 'メンバーの一覧' })).toBeVisible()
    await expectAccessibleScreen(guestPage)

    // メンバー一覧 → 人の紹介 → DM
    await page.getByRole('link', { name: 'メンバー', exact: true }).click()
    await page.getByRole('button', { name: guest, exact: true }).click()
    const card = page.getByRole('dialog', { name: guest })
    await expect(card).toContainText(`@${guest}`)
    await expect(card).toContainText('オンライン')
    await expectAccessibleScreen(page)
    await card.getByRole('button', { name: 'メッセージを送る' }).click()
    await expect(page.getByRole('heading', { level: 1, name: guest })).toBeFocused()
    // 最初の投稿があるまで、相手の一覧には出ない
    await expect(dmList(guestPage)).toBeHidden()

    await input(page).fill('はじめまして')
    await input(page).press('Enter')

    await expect(dmList(page).getByRole('link', { name: guest })).toHaveAttribute(
      'aria-current',
      'page',
    )
    await dmList(guestPage).getByRole('link', { name: owner }).click()
    await expect(bodies(guestPage)).toHaveText(['はじめまして'])
    await expectAccessibleScreen(guestPage)
    // 相手が読むと、数を付けずに「既読」とだけ出る（AC-F62-1）
    await expect(
      page.getByRole('log', { name: '投稿' }).getByText('既読', { exact: true }),
    ).toBeVisible()
    await input(guestPage).fill('よろしく')
    await input(guestPage).press('Enter')
    await expect(bodies(page)).toHaveText(['はじめまして', 'よろしく'])

    // 最後に開いていた DM を開き直す（AC-F13-1）
    const dmUrl = page.url()
    await page.goto('/')
    await expect(page).toHaveURL(dmUrl)

    // 相手をキックすると、読めるが送れない
    await page.getByRole('link', { name: 'メンバー', exact: true }).click()
    await page.getByRole('button', { name: `${guest} をキック` }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'キックする' }).click()
    await expect(page.getByRole('dialog')).toBeHidden()
    await dmList(page).getByRole('link', { name: guest }).click()
    await expect(bodies(page)).toHaveText(['はじめまして', 'よろしく'])
    await expect(page.getByText(/メッセージを送れません/)).toBeVisible()
    await expect(input(page)).toBeHidden()
    await expectAccessibleScreen(page)
  } finally {
    await context.close()
  }
})
