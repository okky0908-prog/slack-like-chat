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

test('AC-F25-1 AC-F22-4 AC-F21-1 D-03で編集し_プライベートにして_最後の1人が退出すると消え_S-22から削除できる', async ({
  page,
}) => {
  await signUp(page)
  await page.getByRole('button', { name: 'ワークスペースを作る' }).click()
  const createWorkspace = page.getByRole('dialog', { name: 'ワークスペースを作る' })
  await createWorkspace.getByLabel('名前').fill('詳細の確認')
  await createWorkspace.getByRole('button', { name: '作る' }).click()
  await expect(page.getByRole('heading', { level: 1, name: '# general' })).toBeVisible()
  const sidebar = page.getByRole('navigation', { name: 'サイドバー' })
  const create = page.getByRole('dialog', { name: 'チャンネルを作る' })
  for (const name of ['temp', 'old']) {
    await sidebar.getByRole('button', { name: 'チャンネルを作る' }).click()
    await create.getByLabel('名前').fill(name)
    await create.getByRole('button', { name: '作る' }).click()
    await expect(page.getByRole('heading', { level: 1, name: `# ${name}` })).toBeVisible()
  }
  await sidebar.getByRole('link', { name: '# temp' }).click()

  // 見出しの名前から D-03 を開き、名前と説明を変える（英字は小文字にそろう）
  await page.getByRole('button', { name: '# temp' }).click()
  const details = page.getByRole('dialog', { name: 'チャンネルの詳細' })
  await details.getByRole('button', { name: '編集' }).click()
  await details.getByLabel('名前').fill('Temp2')
  await details.getByLabel('説明').fill('しばらく使う')
  await expectAccessibleScreen(page)
  await details.getByRole('button', { name: '保存' }).click()
  await expect(details.getByText('# temp2')).toBeVisible()
  await expect(details.getByText('しばらく使う')).toBeVisible()
  // 名前を変えずに説明だけを変えても、同じ名前があるとは言われない（名前も一緒に送るため）
  await details.getByRole('button', { name: '編集' }).click()
  await details.getByLabel('説明').fill('しばらく使う場所')
  await details.getByRole('button', { name: '保存' }).click()
  await expect(details.getByText('しばらく使う場所')).toBeVisible()

  // プライベートにする（参加していない人から見えなくなることを示す）
  await details.getByRole('button', { name: 'プライベートにする' }).click()
  const toPrivate = page.getByRole('dialog', { name: 'プライベートにする' })
  await expect(toPrivate).toContainText('招待された人しか参加できなくなります')
  await toPrivate.getByRole('button', { name: 'プライベートにする' }).click()
  await expect(page.getByRole('heading', { level: 1, name: '🔒 temp2' })).toBeVisible()
  await expect(sidebar.getByRole('link', { name: '🔒 temp2' })).toBeVisible()

  // 参加しているのが自分だけなので、退出すると消える
  await details.getByRole('button', { name: 'チャンネルから退出する' }).click()
  const leave = page.getByRole('dialog', { name: 'チャンネルから退出する' })
  await expect(leave).toContainText('退出するとチャンネルが削除されます')
  await expectAccessibleScreen(page)
  await leave.getByRole('button', { name: '退出して削除する' }).click()
  await expect(page.getByRole('heading', { level: 1, name: '# general' })).toBeFocused()
  await expect(sidebar.getByRole('link', { name: '🔒 temp2' })).toHaveCount(0)

  // S-22 の詳細から削除する。S-22 に残り、一覧から消える
  await sidebar.getByRole('link', { name: 'チャンネルを探す' }).click()
  const list = page.getByRole('list', { name: 'チャンネル一覧' })
  await expect(list.getByRole('listitem')).toHaveCount(2)
  await list.getByRole('button', { name: 'old の詳細' }).click()
  await details.getByRole('button', { name: 'チャンネルを削除する' }).click()
  await page
    .getByRole('dialog', { name: 'チャンネルを削除する' })
    .getByRole('button', { name: '削除する' })
    .click()
  await expect(list.getByRole('listitem')).toHaveCount(1)
  await expect(page.getByRole('heading', { level: 1, name: 'チャンネルを探す' })).toBeFocused()
  await expect(sidebar.getByRole('link', { name: '# old' })).toHaveCount(0)
})

test('AC-F27-1 AC-F23-1 AC-F23-2 AC-F27-2 見出しの参加者の数からD-03の参加者を開き_D-04で招待し_外せる', async ({
  page,
  browser,
}) => {
  await signUp(page)
  await page.getByRole('button', { name: 'ワークスペースを作る' }).click()
  const createWorkspace = page.getByRole('dialog', { name: 'ワークスペースを作る' })
  await createWorkspace.getByLabel('名前').fill('参加者の確認')
  await createWorkspace.getByRole('button', { name: '作る' }).click()
  await expect(page.getByRole('heading', { level: 1, name: '# general' })).toBeVisible()
  await openWorkspaceSettings(page)
  const inviteLink = page.getByRole('region', { name: '招待リンク' })
  await inviteLink.getByRole('button', { name: '発行する' }).click()
  const link = new URL(await inviteLink.getByLabel('招待リンク').inputValue()).pathname

  // メンバーが参加する（Cookie を分けた別の窓）
  const other = await browser.newContext()
  const member = await other.newPage()
  const memberName = newUsername()
  await member.goto('/signup')
  await member.getByLabel('ユーザーID').fill(memberName)
  await member.getByLabel('パスワード', { exact: true }).fill(PASSWORD)
  await member.getByRole('button', { name: '登録', exact: true }).click()
  await expect(
    member.getByRole('heading', { level: 1, name: 'ワークスペースがありません' }),
  ).toBeVisible()
  await member.goto(link)
  await member.getByRole('button', { name: '参加する' }).click()
  await expect(member.getByRole('heading', { level: 1, name: '# general' })).toBeVisible()

  // オーナーが説明付きのプライベートを作る。見出しに説明と参加者の数が出る
  const sidebar = page.getByRole('navigation', { name: 'サイドバー' })
  await sidebar.getByRole('button', { name: 'チャンネルを作る' }).click()
  const create = page.getByRole('dialog', { name: 'チャンネルを作る' })
  await create.getByLabel('名前').fill('secret')
  await create.getByLabel('説明').fill('内緒の相談')
  await create.getByRole('radio', { name: 'プライベート' }).check()
  await create.getByRole('button', { name: '作る' }).click()
  await expect(page.getByRole('heading', { level: 1, name: '🔒 secret' })).toBeVisible()
  await expect(page.getByText('内緒の相談')).toBeVisible()

  // 参加者の数から開くと、参加者の見出しにフォーカスが移る
  await page.getByRole('button', { name: '参加者 1人' }).click()
  const details = page.getByRole('dialog', { name: 'チャンネルの詳細' })
  await expect(details.getByRole('heading', { name: '参加者' })).toBeFocused()
  await expect(details.getByRole('list', { name: '参加者' }).getByRole('listitem')).toHaveCount(1)

  // D-04 の候補は、まだ参加していないメンバー（メンバーの1人）だけ
  await details.getByRole('button', { name: '招待する' }).click()
  const invite = page.getByRole('dialog', { name: '人を招待する' })
  const candidates = invite.getByRole('group', { name: '招待する人' })
  await expect(candidates.getByRole('checkbox')).toHaveCount(1)
  await expect(invite).toContainText('過去の投稿も読めるようになります')
  await candidates.getByRole('checkbox').check()
  await expectAccessibleScreen(page)
  await invite.getByRole('button', { name: '招待する' }).click()
  await expect(invite).toHaveCount(0)
  await expect(details.getByRole('list', { name: '参加者' }).getByRole('listitem')).toHaveCount(2)

  // 招待された人には、読み込み直すとサイドバーに出る（再読み込みなしで出るのは段階2 の11本目）
  await member.reload()
  const memberSidebar = member.getByRole('navigation', { name: 'サイドバー' })
  await expect(memberSidebar.getByRole('link', { name: '🔒 secret' })).toBeVisible()

  // オーナーが外す。外された人は、読み込み直すと見られない
  await details.getByRole('button', { name: `${memberName} を外す` }).click()
  const remove = page.getByRole('dialog', { name: 'チャンネルから外す' })
  await expect(remove).toContainText('招待されないと戻れません')
  await expectAccessibleScreen(page)
  await remove.getByRole('button', { name: '外す' }).click()
  await expect(details.getByRole('list', { name: '参加者' }).getByRole('listitem')).toHaveCount(1)
  await expect(details.getByRole('heading', { name: '参加者' })).toBeFocused()
  await details.getByRole('button', { name: '閉じる' }).click()
  await expect(page.getByRole('button', { name: '参加者 1人' })).toBeVisible()
  await member.reload()
  await expect(memberSidebar.getByRole('link', { name: '# general' })).toBeVisible()
  await expect(memberSidebar.getByRole('link', { name: '🔒 secret' })).toHaveCount(0)
  await other.close()
})
