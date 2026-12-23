import { expect, test, type Page } from '@playwright/test'
import { signUp } from './support/accounts.ts'
import { expectAccessibleScreen } from './support/checks.ts'

function createDialog(page: Page) {
  return page.getByRole('dialog', { name: 'ワークスペースを作る' })
}

/** D-01 で名前を入れて作り、`#general` が開くのを待つ */
async function createWorkspace(page: Page, name: string) {
  const dialog = createDialog(page)
  await dialog.getByLabel('名前').fill(name)
  await dialog.getByRole('button', { name: '作る' }).click()
  await expect(page.getByRole('heading', { level: 1, name: '# general' })).toBeVisible()
  await expect(page.getByRole('button', { name: /ワークスペースの切替/ })).toContainText(name)
}

async function openSwitcher(page: Page) {
  await page.getByRole('button', { name: /ワークスペースの切替/ }).click()
  return page.getByRole('list', { name: 'ワークスペース' })
}

test('S-10・D-01・ワークスペースの枠は_axeの違反がなく_幅320pxで横スクロールが出ない', async ({
  page,
}) => {
  await signUp(page)
  await expectAccessibleScreen(page)

  await page.getByRole('button', { name: 'ワークスペースを作る' }).click()
  await expect(createDialog(page)).toBeVisible()
  await expectAccessibleScreen(page)

  await createWorkspace(page, 'とても長い名前のワークスペースでも枠からはみ出さないことを確かめる')
  await expectAccessibleScreen(page)
  await openSwitcher(page)
  await expectAccessibleScreen(page)
})

test('AC-F10-2 D-01は_51文字の名前なら理由を出して作らず_Escで閉じると開いたボタンに戻る', async ({
  page,
}) => {
  await signUp(page)
  const opener = page.getByRole('button', { name: 'ワークスペースを作る' })
  await opener.click()
  const dialog = createDialog(page)
  // 開くと、名前の欄にフォーカスが入る
  await expect(dialog.getByLabel('名前')).toBeFocused()

  await dialog.getByLabel('名前').fill('あ'.repeat(51))
  await dialog.getByRole('button', { name: '作る' }).click()
  await expect(dialog.getByText('名前は50文字以内にしてください')).toBeVisible()

  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(opener).toBeFocused()
})

test('AC-F10-1 AC-F13-1 作るとgeneralが開き_切替で移れて_トップを開き直すと最後に開いていたワークスペースが開く', async ({
  page,
}) => {
  await signUp(page)
  await page.getByRole('button', { name: 'ワークスペースを作る' }).click()
  await createWorkspace(page, '開発')
  const first = page.url()

  // 切替から2つ目を作る
  const menu = await openSwitcher(page)
  await menu.getByRole('button', { name: 'ワークスペースを作る' }).click()
  await createWorkspace(page, '営業')
  const second = page.url()
  expect(second).not.toBe(first)

  // 切替で1つ目へ移る
  const again = await openSwitcher(page)
  await expect(again.getByRole('link')).toHaveText(['開発', '営業', 'ワークスペースの設定'])
  await again.getByRole('link', { name: '開発' }).click()
  await expect(page.getByRole('button', { name: /ワークスペースの切替/ })).toContainText('開発')
  await expect(page).toHaveURL(first)

  // トップを開き直すと、最後に開いていた1つ目が開く
  await page.goto('/')
  await expect(page).toHaveURL(first)
  await expect(page.getByRole('heading', { level: 1, name: '# general' })).toBeVisible()
})
