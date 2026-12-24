import { expect, test } from '@playwright/test'
import { newUsername, openWorkspaceSettings, PASSWORD, signUp } from './support/accounts.ts'
import { expectAccessibleScreen } from './support/checks.ts'

test('AC-F20-1 AC-F22-1 AC-F22-2 オーナーがD-02で作ったチャンネルに_メンバーがS-22から参加し_プライベートは見えない', async ({
  page,
  browser,
}) => {
  // オーナーがワークスペースを作り、招待リンクを発行する
  await signUp(page)
  await page.getByRole('button', { name: 'ワークスペースを作る' }).click()
  const createWorkspace = page.getByRole('dialog', { name: 'ワークスペースを作る' })
  await createWorkspace.getByLabel('名前').fill('チャンネルの確認')
  await createWorkspace.getByRole('button', { name: '作る' }).click()
  await expect(page.getByRole('heading', { level: 1, name: '# general' })).toBeVisible()
  await openWorkspaceSettings(page)
  const invite = page.getByRole('region', { name: '招待リンク' })
  await invite.getByRole('button', { name: '発行する' }).click()
  const link = new URL(await invite.getByLabel('招待リンク').inputValue()).pathname

  // オーナーが、サイドバーの「チャンネルを作る」から、パブリックとプライベートを1つずつ作る
  const sidebar = page.getByRole('navigation', { name: 'サイドバー' })
  await sidebar.getByRole('button', { name: 'チャンネルを作る' }).click()
  const dialog = page.getByRole('dialog', { name: 'チャンネルを作る' })
  await expect(dialog.getByRole('radio', { name: 'パブリック' })).toBeChecked()
  await expectAccessibleScreen(page)
  await dialog.getByLabel('名前').fill('Design')
  await dialog.getByLabel('説明').fill('見た目の相談')
  await dialog.getByRole('button', { name: '作る' }).click()
  await expect(page.getByRole('heading', { level: 1, name: '# design' })).toBeFocused()
  await expect(sidebar.getByRole('link', { name: '# design' })).toHaveAttribute(
    'aria-current',
    'page',
  )

  await sidebar.getByRole('button', { name: 'チャンネルを作る' }).click()
  await dialog.getByLabel('名前').fill('secret')
  await dialog.getByRole('radio', { name: 'プライベート' }).check()
  await dialog.getByRole('button', { name: '作る' }).click()
  await expect(page.getByRole('heading', { level: 1, name: '🔒 secret' })).toBeVisible()

  // 同じ名前（大文字と小文字の違いだけ）では作れない
  await sidebar.getByRole('button', { name: 'チャンネルを作る' }).click()
  await dialog.getByLabel('名前').fill('DESIGN')
  await dialog.getByRole('button', { name: '作る' }).click()
  await expect(dialog.getByText('その名前のチャンネルはもうあります')).toBeVisible()
  await dialog.getByRole('button', { name: 'やめる' }).click()

  // 招待される人は、Cookie を分けた別の窓で登録して参加する
  const other = await browser.newContext()
  const member = await other.newPage()
  await member.goto('/signup')
  await member.getByLabel('ユーザーID').fill(newUsername())
  await member.getByLabel('パスワード', { exact: true }).fill(PASSWORD)
  await member.getByRole('button', { name: '登録', exact: true }).click()
  await expect(
    member.getByRole('heading', { level: 1, name: 'ワークスペースがありません' }),
  ).toBeVisible()
  await member.goto(link)
  await member.getByRole('button', { name: '参加する' }).click()
  await expect(member.getByRole('heading', { level: 1, name: '# general' })).toBeVisible()

  // メンバーは S-22 でパブリックだけを見つけ、絞り込んでから参加する。作るボタンは出ない
  await member
    .getByRole('navigation', { name: 'サイドバー' })
    .getByRole('link', { name: 'チャンネルを探す' })
    .click()
  await expect(member.getByRole('heading', { level: 1, name: 'チャンネルを探す' })).toBeFocused()
  const list = member.getByRole('list', { name: 'チャンネル一覧' })
  await expect(list.getByRole('listitem')).toHaveCount(2)
  await expect(list).not.toContainText('secret')
  await expect(member.getByRole('button', { name: 'チャンネルを作る' })).toHaveCount(0)
  await expectAccessibleScreen(member)
  await member.getByLabel('絞り込み').fill('ＤＥＳ')
  await expect(list.getByRole('listitem')).toHaveCount(1)
  await member.getByRole('button', { name: 'design に参加する' }).click()
  await expect(member.getByRole('heading', { level: 1, name: '# design' })).toBeVisible()
  await expect(
    member.getByRole('navigation', { name: 'サイドバー' }).getByRole('link', { name: '# design' }),
  ).toHaveAttribute('aria-current', 'page')
  await other.close()
})
