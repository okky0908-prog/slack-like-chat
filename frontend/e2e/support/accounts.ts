import { expect, type Page } from '@playwright/test'

/** テストごとに重ならないユーザーID（4〜20文字の小文字・数字）。DB は開発と共有なので、毎回新しく作る */
export function newUsername() {
  return `e2e${Date.now().toString(36)}${Math.floor(Math.random() * 1000)}`
}

export const PASSWORD = 'correct horse'

/** S-02 で新しいユーザーを登録し、ログインした状態にする。登録したユーザーID を返す */
export async function signUp(page: Page): Promise<string> {
  const username = newUsername()
  await page.goto('/signup')
  await page.getByLabel('ユーザーID').fill(username)
  await page.getByLabel('パスワード', { exact: true }).fill(PASSWORD)
  await page.getByRole('button', { name: '登録', exact: true }).click()
  await expect(page.getByText(`${username} さんでログインしています`)).toBeVisible()
  return username
}
