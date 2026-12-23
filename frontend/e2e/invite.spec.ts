import { expect, test, type Page } from '@playwright/test'
import {
  newUsername,
  openFromMeMenu,
  openWorkspaceSettings,
  PASSWORD,
  signUp,
} from './support/accounts.ts'
import { expectAccessibleScreen } from './support/checks.ts'

const UNUSABLE = 'この招待リンクは使えません。新しいリンクを、オーナーに頼んでください'

/** 登録してワークスペースを作り、その ID を返す */
async function ownerWithWorkspace(page: Page, name: string): Promise<number> {
  await signUp(page)
  await page.getByRole('button', { name: 'ワークスペースを作る' }).click()
  const dialog = page.getByRole('dialog', { name: 'ワークスペースを作る' })
  await dialog.getByLabel('名前').fill(name)
  await dialog.getByRole('button', { name: '作る' }).click()
  await expect(page.getByRole('heading', { level: 1, name: '# general' })).toBeVisible()
  return Number(new URL(page.url()).pathname.split('/')[2])
}

/** S-26 を開き、招待リンクを発行して、そのトークンを返す */
async function issueInvite(page: Page): Promise<string> {
  await openWorkspaceSettings(page)
  const section = page.getByRole('region', { name: '招待リンク' })
  await section.getByRole('button', { name: '発行する' }).click()
  const url = await section.getByLabel('招待リンク').inputValue()
  return new URL(url).pathname.split('/')[2]
}

test('AC-F12-1 AC-F12-2 AC-F12-3 未ログインでリンクを開き_登録すると招待に戻って参加でき_開き直すとワークスペースが開く', async ({
  page,
  browser,
}) => {
  const workspaceId = await ownerWithWorkspace(page, '招待の確認')
  const token = await issueInvite(page)

  // 招待される人は、Cookie を分けた別の窓で開く
  const other = await browser.newContext()
  const guest = await other.newPage()
  await guest.goto(`/invite/${token}`)
  await expect(
    guest.getByRole('heading', { level: 1, name: 'ワークスペースへの招待' }),
  ).toBeVisible()
  await expect(guest.getByText('招待の確認')).toBeVisible()
  await expect(guest.getByText('メンバー 1人')).toBeVisible()
  await expectAccessibleScreen(guest)

  await guest.getByRole('link', { name: '登録して参加' }).click()
  await expect(guest.getByRole('heading', { level: 1, name: '新規登録' })).toBeVisible()
  await guest.getByLabel('ユーザーID').fill(newUsername())
  await guest.getByLabel('パスワード', { exact: true }).fill(PASSWORD)
  await guest.getByRole('button', { name: '登録', exact: true }).click()

  // 登録のあとに招待へ戻り、参加できる
  await expect(guest.getByRole('button', { name: '参加する' })).toBeVisible()
  await expect(guest).toHaveURL(new RegExp(`/invite/${token}$`))
  await expectAccessibleScreen(guest)
  await guest.getByRole('button', { name: '参加する' }).click()
  await expect(guest.getByRole('heading', { level: 1, name: '# general' })).toBeVisible()
  await expect(guest.getByRole('button', { name: /ワークスペースの切替/ })).toContainText(
    '招待の確認',
  )

  // 参加済みの人がもう一度開くと、そのワークスペースへ移る
  await guest.goto(`/invite/${token}`)
  await expect(guest).toHaveURL(new RegExp(`/w/${workspaceId}/c/\\d+$`))
  await other.close()
})

test('AC-F12-4 使えないリンクは案内を出し_どの画面にも参照元を伝えない設定がある', async ({
  page,
}) => {
  await page.goto(`/invite/${'A'.repeat(43)}`)

  await expect(page.getByText(UNUSABLE)).toBeVisible()
  await expect(page.locator('meta[name="referrer"]')).toHaveAttribute('content', 'same-origin')
  await expectAccessibleScreen(page)
})

test('AC-F04-4 オーナーのワークスペースがあれば_S-31に一覧が出て退会のボタンを押せない', async ({
  page,
}) => {
  await ownerWithWorkspace(page, '退会の前の確認')
  await openFromMeMenu(page, 'アカウントの設定')

  const section = page.getByRole('region', { name: '退会' })
  await expect(section.getByRole('link', { name: '退会の前の確認' })).toBeVisible()
  await expect(section.getByRole('button', { name: '退会する' })).toBeDisabled()
  await expectAccessibleScreen(page)

  // 一覧のリンクから S-26 が開く
  await section.getByRole('link', { name: '退会の前の確認' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'ワークスペースの設定' })).toBeVisible()
})
