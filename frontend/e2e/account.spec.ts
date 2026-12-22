import { expect, test, type Page } from '@playwright/test'
import { PASSWORD, signUp } from './support/accounts.ts'
import { expectAccessibleScreen } from './support/checks.ts'

const NEW_PASSWORD = 'battery staple'

async function openAccount(page: Page) {
  await page.getByRole('link', { name: 'アカウントの設定' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'アカウントの設定' })).toBeVisible()
}

function section(page: Page, name: string) {
  return page.getByRole('region', { name })
}

async function logIn(page: Page, username: string, password: string) {
  await page.goto('/login')
  await page.getByLabel('ユーザーID').fill(username)
  await page.getByLabel('パスワード', { exact: true }).fill(password)
  await page.getByRole('button', { name: 'ログイン', exact: true }).click()
}

test('S-31 アカウントの設定の画面は_理由を出した状態でもaxeの違反がなく_幅320pxで横スクロールが出ない', async ({
  page,
}) => {
  await signUp(page)
  await openAccount(page)
  await expectAccessibleScreen(page)

  // 今のパスワードを入れずに送り、欄の理由を出した状態でも見る（入れていないときは数えない）
  await section(page, 'パスワードの変更')
    .getByRole('button', { name: 'パスワードを変える' })
    .click()
  await expect(page.getByText('今のパスワードを入れてください')).toBeVisible()
  await expectAccessibleScreen(page)
})

test('AC-F04-1 AC-F04-2 AC-F04-3 パスワードを変えると_ほかのブラウザはログアウトし_新しいパスワードだけでログインできる', async ({
  page,
  browser,
}) => {
  const username = await signUp(page)
  // ほかのブラウザ（Cookie を分けた別の窓）でも、同じユーザーでログインしておく
  const other = await browser.newContext()
  const otherPage = await other.newPage()
  await logIn(otherPage, username, PASSWORD)
  await expect(otherPage.getByText(`${username} さんでログインしています`)).toBeVisible()

  await openAccount(page)
  const form = section(page, 'パスワードの変更')
  await form.getByLabel('今のパスワード', { exact: true }).fill('wrong password')
  await form.getByLabel('新しいパスワード', { exact: true }).fill(NEW_PASSWORD)
  await form.getByRole('button', { name: 'パスワードを変える' }).click()
  await expect(form.getByText('今のパスワードが違います')).toBeVisible()

  await form.getByLabel('今のパスワード', { exact: true }).fill(PASSWORD)
  await form.getByRole('button', { name: 'パスワードを変える' }).click()
  await expect(page.getByRole('status')).toHaveText(
    'パスワードを変えました。ほかのブラウザはログアウトしました',
  )

  // 変えたブラウザは使い続けられる
  await page.reload()
  await expect(page.getByRole('heading', { level: 1, name: 'アカウントの設定' })).toBeVisible()
  // ほかのブラウザは、開き直すとログインの画面になる
  await otherPage.reload()
  await expect(otherPage.getByRole('heading', { level: 1, name: 'ログイン' })).toBeVisible()

  await logIn(otherPage, username, PASSWORD)
  await expect(otherPage.getByRole('alert')).toHaveText('ユーザーID かパスワードが違います')
  await logIn(otherPage, username, NEW_PASSWORD)
  await expect(otherPage.getByText(`${username} さんでログインしています`)).toBeVisible()
  await other.close()
})

test('AC-F04-5 退会すると_S-01に退会したことが出て_ログインも同じユーザーIDでの登録もできない', async ({
  page,
}) => {
  const username = await signUp(page)
  await openAccount(page)

  const form = section(page, '退会')
  await form.getByLabel('今のパスワード', { exact: true }).fill(PASSWORD)
  await form.getByRole('button', { name: '退会する' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'ログイン' })).toBeVisible()
  await expect(page.getByRole('status')).toHaveText('退会しました。ご利用ありがとうございました')
  await expect(page).toHaveURL(/\/login$/)

  await logIn(page, username, PASSWORD)
  await expect(page.getByRole('alert')).toHaveText('ユーザーID かパスワードが違います')

  await page.goto('/signup')
  await page.getByLabel('ユーザーID').fill(username)
  await page.getByLabel('パスワード', { exact: true }).fill(PASSWORD)
  await page.getByRole('button', { name: '登録', exact: true }).click()
  await expect(page.getByText('このユーザーID は使われています')).toBeVisible()
})
