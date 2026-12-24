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

test('AC-F13-1 AC-F22-4 狭い画面ではサイドバーを開け閉めし_最後に開いていたチャンネルが開き_退会で消えるプライベートが示される', async ({
  page,
}) => {
  await signUp(page)
  await page.getByRole('button', { name: 'ワークスペースを作る' }).click()
  const createWorkspace = page.getByRole('dialog', { name: 'ワークスペースを作る' })
  await createWorkspace.getByLabel('名前').fill('狭い画面の確認')
  await createWorkspace.getByRole('button', { name: '作る' }).click()
  await expect(page.getByRole('heading', { level: 1, name: '# general' })).toBeVisible()
  const workspacePath = new URL(page.url()).pathname.replace(/\/c\/\d+$/, '')

  // 自分だけのプライベートを作る（退会で消えるもの）
  const sidebar = page.getByRole('navigation', { name: 'サイドバー' })
  await sidebar.getByRole('button', { name: 'チャンネルを作る' }).click()
  const dialog = page.getByRole('dialog', { name: 'チャンネルを作る' })
  await dialog.getByLabel('名前').fill('memo')
  await dialog.getByRole('radio', { name: 'プライベート' }).check()
  await dialog.getByRole('button', { name: '作る' }).click()
  await expect(page.getByRole('heading', { level: 1, name: '🔒 memo' })).toBeVisible()

  // 640px 未満では、本体だけを出し、左上のボタンでサイドバーを開く
  await page.setViewportSize({ width: 375, height: 700 })
  const open = page.getByRole('button', { name: 'サイドバーを開く' })
  await expect(sidebar).toBeHidden()
  await open.click()
  await expect(sidebar).toBeVisible()
  await expect(page.getByRole('heading', { level: 1, name: '🔒 memo' })).toBeHidden()
  await expect(page.getByRole('button', { name: 'サイドバーを閉じる' })).toBeFocused()
  await expectAccessibleScreen(page)

  // リンクで移ると閉じ、本体を出す
  await sidebar.getByRole('link', { name: '# general' }).click()
  await expect(page.getByRole('heading', { level: 1, name: '# general' })).toBeFocused()
  await expect(sidebar).toBeHidden()

  // Esc で閉じると、開くボタンへフォーカスが戻る
  await open.click()
  await page.keyboard.press('Escape')
  await expect(sidebar).toBeHidden()
  await expect(open).toBeFocused()

  // 最後に開いていたチャンネルが、/w/:id で開く
  await open.click()
  await sidebar.getByRole('link', { name: '🔒 memo' }).click()
  await expect(page.getByRole('heading', { level: 1, name: '🔒 memo' })).toBeVisible()
  await page.goto(workspacePath)
  await expect(page.getByRole('heading', { level: 1, name: '🔒 memo' })).toBeVisible()

  // 640px 以上に戻すと、開く・閉じるボタンは出さず、サイドバーと本体を並べる
  await page.setViewportSize({ width: 1280, height: 800 })
  await expect(sidebar).toBeVisible()
  await expect(open).toBeHidden()

  // 退会の前の確認に、消えるプライベートの名前とワークスペースが出る
  await page.goto('/settings/account')
  await expect(
    page.getByRole('list', { name: '退会で消えるチャンネル' }).getByRole('listitem'),
  ).toHaveText(['🔒 memo（狭い画面の確認）'])
})
