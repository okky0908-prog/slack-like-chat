import { expect, test } from '@playwright/test'
import { newUsername, openWorkspaceSettings, PASSWORD, signUp } from './support/accounts.ts'
import { expectAccessibleScreen } from './support/checks.ts'

test('AC-F14-1 AC-F14-2 AC-F15-1 AC-F15-4 S-23で絞り込み_確かめてからキックすると一覧から消え_前の招待リンクは使えない', async ({
  page,
  browser,
}) => {
  // オーナーがワークスペースを作り、S-26 で招待リンクを発行する
  const ownerName = await signUp(page)
  await page.getByRole('button', { name: 'ワークスペースを作る' }).click()
  const create = page.getByRole('dialog', { name: 'ワークスペースを作る' })
  await create.getByLabel('名前').fill('キックの確認')
  await create.getByRole('button', { name: '作る' }).click()
  await expect(page.getByRole('heading', { level: 1, name: '# general' })).toBeVisible()
  await openWorkspaceSettings(page)
  const invite = page.getByRole('region', { name: '招待リンク' })
  await invite.getByRole('button', { name: '発行する' }).click()
  const link = new URL(await invite.getByLabel('招待リンク').inputValue()).pathname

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
  await guest.goto(link)
  await guest.getByRole('button', { name: '参加する' }).click()
  await expect(guest.getByRole('heading', { level: 1, name: '# general' })).toBeVisible()

  // オーナーがサイドバーから S-23 を開くと、2人が出る（参加した人も出る。AC-F12-1）
  await page.getByRole('link', { name: 'メンバー', exact: true }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'メンバー' })).toBeFocused()
  const list = page.getByRole('list', { name: 'メンバー一覧' })
  await expect(list.getByRole('listitem')).toHaveCount(2)
  await expect(list.getByRole('listitem').first()).toContainText(`@${ownerName}`)
  await expect(list.getByRole('listitem').first()).toContainText('オーナー')
  await expectAccessibleScreen(page)

  // ユーザーID の一部で絞り込む
  await page.getByLabel('絞り込み').fill(guestName.slice(-4))
  await expect(list.getByRole('listitem')).toHaveCount(1)
  await page.getByLabel('絞り込み').fill('合わない名前')
  await expect(page.getByText('見つかりません')).toBeVisible()
  await page.getByLabel('絞り込み').fill('')

  // キックする（D-05 の初めのフォーカスは「やめる」）
  await page.getByRole('button', { name: `${guestName} をキック` }).click()
  const dialog = page.getByRole('dialog', { name: 'メンバーをキックする' })
  await expect(dialog.getByRole('button', { name: 'やめる' })).toBeFocused()
  await expect(dialog).toContainText('今の招待リンクも使えなくなります')
  await expectAccessibleScreen(page)
  await dialog.getByRole('button', { name: 'キックする' }).click()
  await expect(dialog).toBeHidden()
  await expect(list.getByRole('listitem')).toHaveCount(1)
  await expect(page.getByRole('heading', { level: 1, name: 'メンバー' })).toBeFocused()

  // キックされた人は、前のリンクでは戻れない
  await guest.goto(link)
  await expect(
    guest.getByText('この招待リンクは使えません。新しいリンクを、オーナーに頼んでください'),
  ).toBeVisible()
  await other.close()
})
