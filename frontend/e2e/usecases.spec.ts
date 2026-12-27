import { expect, test, type Browser, type Page } from '@playwright/test'
import {
  expectNoWorkspace,
  openFromMeMenu,
  openWorkspaceSettings,
  PASSWORD,
  signUp,
} from './support/accounts.ts'
import { expectAccessibleScreen } from './support/checks.ts'

/**
 * 段階1 の終わりに通すユースケース（docs/screens.md 5章、docs/test-plan.md 10.4 の17本目）。
 * 配信の要らない部分だけを通す。ほかの人の画面に再読み込みなしで出ること、投稿・会話は段階2 で足す
 */

const NEW_PASSWORD = 'battery staple'

/** Cookie を分けた別の窓で、新しいユーザーを登録する */
async function newPerson(browser: Browser) {
  const context = await browser.newContext()
  const page = await context.newPage()
  const username = await signUp(page)
  return { context, page, username }
}

async function logIn(page: Page, username: string, password: string) {
  await page.goto('/login')
  await page.getByLabel('ユーザーID').fill(username)
  await page.getByLabel('パスワード', { exact: true }).fill(password)
  await page.getByRole('button', { name: 'ログイン', exact: true }).click()
}

/** D-01 で作り、`#general` が開くのを待つ */
async function createWorkspace(page: Page, name: string) {
  const dialog = page.getByRole('dialog', { name: 'ワークスペースを作る' })
  await dialog.getByLabel('名前').fill(name)
  await dialog.getByRole('button', { name: '作る' }).click()
  await expect(page.getByRole('heading', { level: 1, name: '# general' })).toBeVisible()
  await expect(page.getByRole('button', { name: /ワークスペースの切替/ })).toContainText(name)
}

/** S-26 で招待リンクを発行し、道（`/invite/...`）を返す */
async function issueInvite(page: Page) {
  await openWorkspaceSettings(page)
  const invite = page.getByRole('region', { name: '招待リンク' })
  await invite.getByRole('button', { name: '発行する' }).click()
  return new URL(await invite.getByLabel('招待リンク').inputValue()).pathname
}

async function acceptInvite(page: Page, link: string) {
  await page.goto(link)
  await page.getByRole('button', { name: '参加する' }).click()
  await expect(page.getByRole('heading', { level: 1, name: '# general' })).toBeVisible()
}

function sidebar(page: Page) {
  return page.getByRole('navigation', { name: 'サイドバー' })
}

test('UC-01 UC-02 UC-04 UC-14 UC-15 3人で_参加・プライベートへの招待・2つ目のワークスペースの譲渡・退会まで通す', async ({
  page,
  browser,
}) => {
  // UC-01：A が登録し、ワークスペースを作り、招待リンクを発行する
  const a = await signUp(page)
  await page.getByRole('button', { name: 'ワークスペースを作る' }).click()
  await createWorkspace(page, 'UC 開発')
  const link = await issueInvite(page)

  // UC-02：B が招待リンクを開き、登録して参加する。プロフィールを整える。C も同じリンクで参加しておく
  const b = await newPerson(browser)
  await acceptInvite(b.page, link)
  await openFromMeMenu(b.page, 'プロフィールの設定')
  await b.page.getByLabel('表示名').fill('ビー')
  await b.page.getByLabel('ステータス').fill('🎨 デザイン担当')
  await b.page.getByRole('button', { name: '保存' }).click()
  await expect(b.page.getByRole('status')).toHaveText('保存しました')
  const c = await newPerson(browser)
  await acceptInvite(c.page, link)

  // UC-04：A がプライベートチャンネルを作り、B を招待する。C には見えない
  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1, name: '# general' })).toBeVisible()
  await sidebar(page).getByRole('button', { name: 'チャンネルを作る' }).click()
  const create = page.getByRole('dialog', { name: 'チャンネルを作る' })
  await create.getByLabel('名前').fill('plan')
  await create.getByRole('radio', { name: 'プライベート' }).check()
  await create.getByRole('button', { name: '作る' }).click()
  await expect(page.getByRole('heading', { level: 1, name: '🔒 plan' })).toBeVisible()
  const planPath = new URL(page.url()).pathname
  await page.getByRole('button', { name: '参加者 1人' }).click()
  const details = page.getByRole('dialog', { name: 'チャンネルの詳細' })
  await details.getByRole('button', { name: '招待する' }).click()
  const invite = page.getByRole('dialog', { name: '人を招待する' })
  // B のプロフィールの表示名が、候補に出る
  await invite.getByLabel('絞り込み').fill('ビー')
  await invite.getByRole('checkbox', { name: /ビー/ }).check()
  await invite.getByRole('button', { name: '招待する' }).click()
  await expect(details.getByRole('list', { name: '参加者' }).getByRole('listitem')).toHaveCount(2)
  await details.getByRole('button', { name: '閉じる' }).click()

  await b.page.goto('/')
  await sidebar(b.page).getByRole('link', { name: '🔒 plan' }).click()
  await expect(b.page.getByRole('heading', { level: 1, name: '🔒 plan' })).toBeVisible()

  await c.page.goto('/')
  await expect(sidebar(c.page).getByRole('link', { name: '# general' })).toBeVisible()
  await expect(sidebar(c.page).getByRole('link', { name: '🔒 plan' })).toHaveCount(0)
  await sidebar(c.page).getByRole('link', { name: 'チャンネルを探す' }).click()
  await expect(c.page.getByRole('list', { name: 'チャンネル一覧' })).not.toContainText('plan')
  await c.page.goto(planPath)
  await expect(c.page.getByRole('heading', { level: 1, name: '見つかりません' })).toBeVisible()

  // UC-14：A が2つ目のワークスペースを作って切り替え、C を招待し、C に譲渡して退出する（会話は段階2）
  await page.getByRole('button', { name: /ワークスペースの切替/ }).click()
  await page
    .getByRole('list', { name: 'ワークスペース' })
    .getByRole('button', { name: 'ワークスペースを作る' })
    .click()
  await createWorkspace(page, 'UC 営業')
  await page.getByRole('button', { name: /ワークスペースの切替/ }).click()
  await page
    .getByRole('list', { name: 'ワークスペース' })
    .getByRole('link', { name: 'UC 開発' })
    .click()
  await expect(page.getByRole('button', { name: /ワークスペースの切替/ })).toContainText('UC 開発')
  await page.getByRole('button', { name: /ワークスペースの切替/ }).click()
  await page
    .getByRole('list', { name: 'ワークスペース' })
    .getByRole('link', { name: 'UC 営業' })
    .click()
  await expect(page.getByRole('button', { name: /ワークスペースの切替/ })).toContainText('UC 営業')
  const salesLink = await issueInvite(page)
  await acceptInvite(c.page, salesLink)
  await expect(c.page.getByRole('button', { name: /ワークスペースの切替/ })).toContainText(
    'UC 営業',
  )

  await page.reload()
  const transfer = page.getByRole('region', { name: 'オーナーの譲渡' })
  await transfer
    .getByLabel('新しいオーナー')
    .selectOption({ label: `${c.username}（@${c.username}）` })
  await transfer.getByRole('button', { name: '譲渡する' }).click()
  await page
    .getByRole('dialog', { name: 'オーナーを譲渡する' })
    .getByRole('button', { name: '譲渡する' })
    .click()
  await expect(page.getByRole('region', { name: 'オーナーの譲渡' })).toBeHidden()
  await page.getByRole('button', { name: '退出する' }).click()
  await page
    .getByRole('dialog', { name: 'ワークスペースから退出する' })
    .getByRole('button', { name: '退出する' })
    .click()
  // 残った1つ目のワークスペースが開く
  await expect(page.getByRole('button', { name: /ワークスペースの切替/ })).toContainText('UC 開発')
  await page.getByRole('button', { name: /ワークスペースの切替/ }).click()
  await expect(
    page.getByRole('list', { name: 'ワークスペース' }).getByRole('link', { name: 'UC 営業' }),
  ).toHaveCount(0)
  await page.keyboard.press('Escape')

  // UC-15：A がパスワードを変え、別のブラウザがログアウトする
  const aElsewhere = await browser.newContext()
  const aOther = await aElsewhere.newPage()
  await logIn(aOther, a, PASSWORD)
  await expect(aOther.getByRole('heading', { level: 1, name: '# general' })).toBeVisible()
  await openFromMeMenu(page, 'アカウントの設定')
  const password = page.getByRole('region', { name: 'パスワードの変更' })
  await password.getByLabel('今のパスワード', { exact: true }).fill(PASSWORD)
  await password.getByLabel('新しいパスワード', { exact: true }).fill(NEW_PASSWORD)
  await password.getByRole('button', { name: 'パスワードを変える' }).click()
  await expect(page.getByRole('status')).toHaveText(
    'パスワードを変えました。ほかのブラウザはログアウトしました',
  )
  await aOther.reload()
  await expect(aOther.getByRole('heading', { level: 1, name: 'ログイン' })).toBeVisible()

  // オーナーのワークスペース（1つ目）が残っているうちは退会できない。削除してから退会する
  const withdraw = page.getByRole('region', { name: '退会' })
  await expect(withdraw.getByRole('button', { name: '退会する' })).toBeDisabled()
  await withdraw.getByRole('link', { name: 'UC 開発' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'ワークスペースの設定' })).toBeVisible()
  const remove = page.getByRole('region', { name: '削除' })
  await remove.getByLabel('ワークスペースの名前').fill('UC 開発')
  await remove.getByRole('button', { name: '削除する' }).click()
  await expectNoWorkspace(page)

  await openFromMeMenu(page, 'アカウントの設定')
  await expectAccessibleScreen(page)
  await withdraw.getByLabel('今のパスワード', { exact: true }).fill(NEW_PASSWORD)
  await withdraw.getByRole('button', { name: '退会する' }).click()
  await expect(page.getByRole('status')).toHaveText('退会しました。ご利用ありがとうございました')

  // 1つ目は消え、2つ目は C がオーナーのまま残る。投稿が「退会したユーザー」で残ることは段階2
  // B の画面は、操作しなくても理由つきで切り替わる。前の URL は、見つからない画面になる
  await expect(b.page.getByText('UC 開発は削除されました')).toBeVisible()
  await expectNoWorkspace(b.page)
  await b.page.goBack()
  await expect(b.page.getByRole('heading', { level: 1, name: '見つかりません' })).toBeVisible()
  await b.page.goto('/')
  await expectNoWorkspace(b.page)
  await c.page.goto('/')
  await expect(c.page.getByRole('button', { name: /ワークスペースの切替/ })).toContainText(
    'UC 営業',
  )
  await openWorkspaceSettings(c.page)
  await expect(c.page.getByRole('region', { name: '招待リンク' })).toBeVisible()
  for (const context of [b.context, c.context, aElsewhere]) {
    await context.close()
  }
})

test('UC-16 パスワードを5回間違えると_正しいパスワードでもしばらくログインできず_ログイン済みのブラウザは使える', async ({
  page,
  browser,
}) => {
  const username = await signUp(page)
  const other = await browser.newContext()
  const attacker = await other.newPage()

  for (let i = 0; i < 5; i++) {
    await logIn(attacker, username, `wrong password ${i}`)
    await expect(attacker.getByRole('alert')).toHaveText('ユーザーID かパスワードが違います')
  }
  await logIn(attacker, username, PASSWORD)
  await expect(attacker.getByRole('alert')).toContainText(
    'パスワードを何度も間違えたため、このユーザーID のログインを止めています。',
  )
  await expect(attacker.getByRole('alert')).toContainText('分で試せます')
  await expectAccessibleScreen(attacker)

  // 先にログインしていたブラウザは使い続けられる
  await page.reload()
  await expectNoWorkspace(page)
  await other.close()
})
