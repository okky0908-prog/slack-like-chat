import { expect, test, type Page } from '@playwright/test'
import { newUsername, PASSWORD } from './support/accounts.ts'
import { expectAccessibleScreen } from './support/checks.ts'

async function submit(page: Page, username: string, password: string, button: string) {
  await page.getByLabel('ユーザーID').fill(username)
  await page.getByLabel('パスワード', { exact: true }).fill(password)
  await page.getByRole('button', { name: button, exact: true }).click()
}

test('S-01 ログインの画面が開き_axeの違反がなく_幅320pxで横スクロールが出ない', async ({
  page,
}) => {
  await page.goto('/login')

  await expect(page.getByRole('heading', { level: 1, name: 'ログイン' })).toBeVisible()
  await expectAccessibleScreen(page)
})

test('S-02 登録の画面は_項目ごとの理由を出した状態でもaxeの違反がない', async ({ page }) => {
  await page.goto('/signup')
  await submit(page, 'abc', 'short', '登録')

  await expect(page.getByText('ユーザーID は4文字以上にしてください')).toBeVisible()
  await expectAccessibleScreen(page)
})

test('AC-F01-1 AC-F02-1 AC-F02-3 登録してログアウトし_もう一度ログインすると元の画面に戻る', async ({
  page,
}) => {
  const username = newUsername()

  // ログインが要る画面を開くと S-01 へ移り、登録のあとに元の画面へ戻る
  await page.goto('/?from=e2e')
  await expect(page).toHaveURL(/\/login\?next=/)
  await page.getByRole('link', { name: '新規登録' }).click()
  // 画面が切り替わる前に入力すると、ログインの画面の同じ名前の欄に入ってしまう
  await expect(page.getByRole('heading', { level: 1, name: '新規登録' })).toBeVisible()
  await submit(page, username, PASSWORD, '登録')
  await expect(page.getByText(`${username} さんでログインしています`)).toBeVisible()
  await expect(page).toHaveURL(/\/\?from=e2e$/)

  await page.getByRole('link', { name: 'アカウントの設定' }).click()
  await page.getByRole('button', { name: 'ログアウト' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'ログイン' })).toBeVisible()
  await page.goto('/?from=e2e')
  await expect(page).toHaveURL(/\/login\?next=/)

  await submit(page, username, 'wrong password', 'ログイン')
  await expect(page.getByRole('alert')).toHaveText('ユーザーID かパスワードが違います')
  await submit(page, username.toUpperCase(), PASSWORD, 'ログイン')
  await expect(page.getByText(`${username} さんでログインしています`)).toBeVisible()

  // ブラウザを開き直しても続く（Cookie が残る）
  await page.reload()
  await expect(page.getByText(`${username} さんでログインしています`)).toBeVisible()
})

test('S-90 知らないURLは_見つからない画面になる', async ({ page }) => {
  await page.goto('/no/such/page')

  await expect(page.getByRole('heading', { level: 1, name: '見つかりません' })).toBeVisible()
  await expectAccessibleScreen(page)
})
