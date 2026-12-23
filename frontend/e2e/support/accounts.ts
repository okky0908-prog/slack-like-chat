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
  await expectNoWorkspace(page)
  return username
}

/** ログインしたあとの S-10（参加しているワークスペースがない人のトップ）が出るまで待つ */
export async function expectNoWorkspace(page: Page) {
  await expect(
    page.getByRole('heading', { level: 1, name: 'ワークスペースがありません' }),
  ).toBeVisible()
}

/** 自分のメニュー（S-10 とワークスペースの枠にある）を開き、設定の画面へのリンクを押す */
export async function openFromMeMenu(page: Page, link: 'プロフィールの設定' | 'アカウントの設定') {
  await page.getByRole('button', { name: /自分のメニュー/ }).click()
  await page.getByRole('link', { name: link }).click()
  await expect(page.getByRole('heading', { level: 1, name: link })).toBeVisible()
}

/** ワークスペースの枠の左上の切替から、S-26（ワークスペースの設定）を開く */
export async function openWorkspaceSettings(page: Page) {
  await page.getByRole('button', { name: /ワークスペースの切替/ }).click()
  await page.getByRole('link', { name: 'ワークスペースの設定' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'ワークスペースの設定' })).toBeVisible()
}
