import { expect, test, type Page } from '@playwright/test'
import { newUsername, openWorkspaceSettings, PASSWORD, signUp } from './support/accounts.ts'
import { expectAccessibleScreen } from './support/checks.ts'

/** 登録してワークスペースを作り、S-26 を開く */
async function ownerOnSettings(page: Page, name: string) {
  await signUp(page)
  await page.getByRole('button', { name: 'ワークスペースを作る' }).click()
  const dialog = page.getByRole('dialog', { name: 'ワークスペースを作る' })
  await dialog.getByLabel('名前').fill(name)
  await dialog.getByRole('button', { name: '作る' }).click()
  await expect(page.getByRole('heading', { level: 1, name: '# general' })).toBeVisible()
  await openWorkspaceSettings(page)
}

test('AC-F11-3 D-05は初めのフォーカスがやめるで_Escで何もせずに閉じ_発行し直すと前のリンクは使えない', async ({
  page,
}) => {
  await ownerOnSettings(page, '発行し直しの確認')
  await expectAccessibleScreen(page)
  const section = page.getByRole('region', { name: '招待リンク' })
  await section.getByRole('button', { name: '発行する' }).click()
  const link = section.getByLabel('招待リンク')
  const before = await link.inputValue()

  // Esc で閉じると、何もせず、開いたボタンへフォーカスが戻る
  await section.getByRole('button', { name: '発行し直す' }).click()
  const dialog = page.getByRole('dialog', { name: '招待リンクを発行し直す' })
  await expect(dialog.getByRole('button', { name: 'やめる' })).toBeFocused()
  await expectAccessibleScreen(page)
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(section.getByRole('button', { name: '発行し直す' })).toBeFocused()
  await expect(link).toHaveValue(before)

  await section.getByRole('button', { name: '発行し直す' }).click()
  await dialog.getByRole('button', { name: '発行し直す' }).click()
  await expect(dialog).toBeHidden()
  await expect(link).not.toHaveValue(before)

  // 前のリンクは使えない
  await page.goto(new URL(before).pathname)
  await expect(
    page.getByText('この招待リンクは使えません。新しいリンクを、オーナーに頼んでください'),
  ).toBeVisible()
})

test('AC-F16-1 AC-F16-3 AC-F16-4 名前を変え_招待した人に譲渡すると役割が入れ替わり_元のオーナーは退出できる', async ({
  page,
  browser,
}) => {
  await ownerOnSettings(page, '譲渡の確認')
  const name = page.getByRole('region', { name: '名前' })
  await name.getByLabel('名前').fill('譲渡の確認2')
  await name.getByRole('button', { name: '保存' }).click()
  await expect(name.getByText('保存しました')).toBeVisible()
  await expect(page.getByRole('button', { name: /ワークスペースの切替/ })).toContainText(
    '譲渡の確認2',
  )
  const invite = page.getByRole('region', { name: '招待リンク' })
  await invite.getByRole('button', { name: '発行する' }).click()
  const url = await invite.getByLabel('招待リンク').inputValue()

  // 招待される人は、Cookie を分けた別の窓で登録して参加する
  const other = await browser.newContext()
  const guest = await other.newPage()
  const guestName = newUsername()
  await guest.goto('/signup')
  await guest.getByLabel('ユーザーID').fill(guestName)
  await guest.getByLabel('パスワード', { exact: true }).fill(PASSWORD)
  await guest.getByRole('button', { name: '登録', exact: true }).click()
  await expect(
    guest.getByRole('heading', { level: 1, name: 'ワークスペースがありません' }),
  ).toBeVisible()
  await guest.goto(new URL(url).pathname)
  await guest.getByRole('button', { name: '参加する' }).click()
  await expect(guest.getByRole('heading', { level: 1, name: '# general' })).toBeVisible()

  // 譲渡する（相手の一覧は、開いたときに読むので、読み直す）
  await page.reload()
  const transfer = page.getByRole('region', { name: 'オーナーの譲渡' })
  await transfer
    .getByLabel('新しいオーナー')
    .selectOption({ label: `${guestName}（@${guestName}）` })
  await transfer.getByRole('button', { name: '譲渡する' }).click()
  const dialog = page.getByRole('dialog', { name: 'オーナーを譲渡する' })
  await expect(dialog.getByRole('button', { name: 'やめる' })).toBeFocused()
  await dialog.getByRole('button', { name: '譲渡する' }).click()

  // 元のオーナーはメンバーの画面になり、退出できる
  await expect(page.getByRole('region', { name: 'オーナーの譲渡' })).toBeHidden()
  await expect(page.getByRole('heading', { level: 1, name: 'ワークスペースの設定' })).toBeFocused()
  await expectAccessibleScreen(page)
  await page.getByRole('button', { name: '退出する' }).click()
  await page
    .getByRole('dialog', { name: 'ワークスペースから退出する' })
    .getByRole('button', { name: '退出する' })
    .click()
  await expect(
    page.getByRole('heading', { level: 1, name: 'ワークスペースがありません' }),
  ).toBeVisible()

  // 新しいオーナーには、オーナーの区切りが出る
  await openWorkspaceSettings(guest)
  await expect(guest.getByRole('region', { name: '招待リンク' })).toBeVisible()
  await expect(
    guest.getByText('オーナーは退出できません。先に譲渡するか、ワークスペースを削除してください'),
  ).toBeVisible()
  await other.close()
})

test('AC-F16-2 名前が違えば削除せず_正しく入れると削除してS-10へ移る', async ({ page }) => {
  await ownerOnSettings(page, '削除の確認')
  const remove = page.getByRole('region', { name: '削除' })

  await remove.getByLabel('ワークスペースの名前').fill('削除')
  await remove.getByRole('button', { name: '削除する' }).click()
  await expect(remove.getByText('名前が違います')).toBeVisible()

  await remove.getByLabel('ワークスペースの名前').fill('削除の確認')
  await remove.getByRole('button', { name: '削除する' }).click()
  await expect(
    page.getByRole('heading', { level: 1, name: 'ワークスペースがありません' }),
  ).toBeVisible()
})
