import { expect, test, type Browser, type Page } from '@playwright/test'
import {
  expectNoWorkspace,
  newUsername,
  openFromMeMenu,
  openWorkspaceSettings,
  PASSWORD,
  signUp,
} from './support/accounts.ts'
import { draw } from './support/media.ts'
import { controlSocket, OFFLINE, watchServer } from './support/socket.ts'

/**
 * 最後の受け入れの確認（docs/screens.md 6章）。UC-01〜16 を、同じ3人が、上から順に、画面の操作だけで通す。
 * A と B は別のサーバーにつなぐ。細かい条件は、それぞれの機能の E2E で確かめる
 */

// 1本が長いので、止まったらすぐ落とす
test.use({ actionTimeout: 10_000 })

const NEW_PASSWORD = 'battery staple'

const heading = (page: Page, name: string) => page.getByRole('heading', { level: 1, name })
const sidebar = (page: Page) => page.getByRole('navigation', { name: 'サイドバー' })
const log = (page: Page, name = '投稿') => page.getByRole('log', { name })
const post = (page: Page, body: string, list = '投稿') =>
  log(page, list).getByRole('article').filter({ hasText: body })
const input = (page: Page) => page.getByRole('textbox', { name: 'メッセージを入力' })
const activity = (page: Page) => sidebar(page).getByRole('link', { name: /メンションと返信/ })
const details = (page: Page) => page.getByRole('dialog', { name: 'チャンネルの詳細' })
const switcher = (page: Page) => page.getByRole('button', { name: /ワークスペースの切替/ })

async function say(page: Page, body: string) {
  await input(page).fill(body)
  await input(page).press('Enter')
  await expect(post(page, body)).toHaveCount(1)
}

async function openRoom(page: Page, name: string) {
  await sidebar(page)
    .getByRole('link', { name: new RegExp(`^${name}`) })
    .click()
  await expect(heading(page, name)).toBeVisible()
}

async function createWorkspace(page: Page, name: string) {
  const dialog = page.getByRole('dialog', { name: 'ワークスペースを作る' })
  await dialog.getByLabel('名前').fill(name)
  await dialog.getByRole('button', { name: '作る' }).click()
  await expect(heading(page, '# general')).toBeVisible()
  await expect(switcher(page)).toContainText(name)
}

async function issueInvite(page: Page) {
  await openWorkspaceSettings(page)
  const invite = page.getByRole('region', { name: '招待リンク' })
  await invite.getByRole('button', { name: '発行する' }).click()
  return new URL(await invite.getByLabel('招待リンク').inputValue()).pathname
}

async function createChannel(page: Page, name: string, isPrivate: boolean) {
  await sidebar(page).getByRole('button', { name: 'チャンネルを作る' }).click()
  const dialog = page.getByRole('dialog', { name: 'チャンネルを作る' })
  await dialog.getByLabel('名前').fill(name)
  if (isPrivate) {
    await dialog.getByRole('radio', { name: 'プライベート' }).check()
  }
  await dialog.getByRole('button', { name: '作る' }).click()
  await expect(heading(page, `${isPrivate ? '🔒' : '#'} ${name}`)).toBeVisible()
}

async function setDisplayName(page: Page, name: string) {
  await openFromMeMenu(page, 'プロフィールの設定')
  await page.getByLabel('表示名').fill(name)
  await page.getByRole('button', { name: '保存' }).click()
  await expect(page.getByRole('status')).toHaveText('保存しました')
  // 設定の画面にはサイドバーがないので、トップから戻る
  await page.goto('/')
  await expect(heading(page, '# general')).toBeVisible()
}

async function logIn(page: Page, username: string, password: string) {
  await page.goto('/login')
  await page.getByLabel('ユーザーID').fill(username)
  await page.getByLabel('パスワード', { exact: true }).fill(password)
  await page.getByRole('button', { name: 'ログイン', exact: true }).click()
}

/** 招待リンクを開き、登録して参加する */
async function newMember(browser: Browser, link: string) {
  const context = await browser.newContext()
  const page = await context.newPage()
  const server = await watchServer(page)
  const socket = await controlSocket(page)
  const username = newUsername()
  await page.goto(link)
  await page.getByRole('link', { name: '登録して参加' }).click()
  await page.getByLabel('ユーザーID').fill(username)
  await page.getByLabel('パスワード', { exact: true }).fill(PASSWORD)
  await page.getByRole('button', { name: '登録', exact: true }).click()
  await page.getByRole('button', { name: '参加する' }).click()
  await expect(heading(page, '# general')).toBeVisible()
  await socket.ready()
  return { context, page, username, server, socket }
}

test('UC-01〜UC-16 同じ3人が_別のサーバーにつながったまま_上から順に通す', async ({
  page: a,
  browser,
}) => {
  test.setTimeout(120_000)
  const serverOfA = await watchServer(a)

  let link = ''
  let aName = ''
  await test.step('UC-01 A が登録し、ワークスペースを作り、招待リンクを発行する', async () => {
    aName = await signUp(a)
    await a.getByRole('button', { name: 'ワークスペースを作る' }).click()
    await createWorkspace(a, '受け入れ 開発')
    link = await issueInvite(a)
  })

  const bPerson = await newMember(browser, link)
  const b = bPerson.page
  /** A と B が別のサーバーにつながるまで、B が開き直す */
  const separate = () =>
    expect(async () => {
      if (serverOfA() === bPerson.server()) {
        const next = b.waitForEvent('websocket', (ws) => ws.url().endsWith('/ws'))
        await b.reload()
        await next
      }
      expect(serverOfA()).toBeTruthy()
      expect(bPerson.server()).toBeTruthy()
      await expect.poll(bPerson.server, { timeout: 3_000 }).not.toBe(serverOfA())
    }).toPass({ timeout: 30_000 })
  await test.step('UC-02 B が招待リンクから登録して参加し、プロフィールを整える', async () => {
    await setDisplayName(b, 'ビー')
  })
  const cPerson = await newMember(browser, link)
  const c = cPerson.page
  await setDisplayName(c, 'シー')
  await setDisplayName(a, 'エー')

  await test.step('UC-03 A がパブリックを作り、B が探して参加し、会話する', async () => {
    await separate()
    await createChannel(a, 'talk', false)
    await sidebar(b).getByRole('link', { name: 'チャンネルを探す' }).click()
    await b.getByRole('button', { name: 'talk に参加する' }).click()
    await expect(input(b)).toBeVisible()
    await input(a).pressSequentially('見えますか')
    await expect(b.getByText('エーさんが入力中')).toBeVisible()
    await input(a).press('Enter')
    await expect(post(b, '見えますか')).toBeVisible()
    await expect(post(a, '見えますか').getByRole('button', { name: '既読 1' })).toBeVisible()
    await say(b, '見えています')
    await expect(post(a, '見えています')).toBeVisible()
  })

  await test.step('UC-04 A がプライベートを作り、B を招待する。C には見えない', async () => {
    await createChannel(a, 'plan', true)
    await a.getByRole('button', { name: '参加者 1人' }).click()
    await details(a).getByRole('button', { name: '招待する' }).click()
    const invite = a.getByRole('dialog', { name: '人を招待する' })
    await invite.getByRole('checkbox', { name: /ビー/ }).check()
    await invite.getByRole('button', { name: '招待する' }).click()
    await expect(
      details(a).getByRole('list', { name: '参加者' }).getByRole('listitem'),
    ).toHaveCount(2)
    await details(a).getByRole('button', { name: '閉じる' }).click()
    await say(a, '内緒の計画')
    await openRoom(b, '🔒 plan')
    await expect(post(b, '内緒の計画')).toBeVisible()
    await sidebar(c).getByRole('link', { name: 'チャンネルを探す' }).click()
    const list = c.getByRole('list', { name: 'チャンネル一覧' })
    await expect(list).toContainText('talk')
    await expect(list).not.toContainText('plan')
    await expect(sidebar(c).getByRole('link', { name: /plan/ })).toHaveCount(0)
  })

  await test.step('UC-05 B が A に DM を送り、A がメンバー一覧でオンラインを確かめて返す', async () => {
    await sidebar(b).getByRole('link', { name: 'メンバー', exact: true }).click()
    await b.getByRole('button', { name: 'エー', exact: true }).click()
    await b.getByRole('dialog').getByRole('button', { name: 'メッセージを送る' }).click()
    await expect(heading(b, 'エー')).toBeVisible()
    await say(b, '相談があります')
    await expect(
      a.getByRole('list', { name: 'ダイレクトメッセージ' }).getByRole('link', { name: /ビー/ }),
    ).toHaveAccessibleName(/未読 1件/)
    await sidebar(a).getByRole('link', { name: 'メンバー', exact: true }).click()
    await a.getByRole('button', { name: 'ビー', exact: true }).click()
    const card = a.getByRole('dialog', { name: 'ビー' })
    await expect(card).toContainText('オンライン')
    await card.getByRole('button', { name: 'メッセージを送る' }).click()
    await expect(post(a, '相談があります')).toBeVisible()
    await say(a, 'どうぞ')
    await expect(post(b, 'どうぞ')).toBeVisible()
  })

  await test.step('UC-06 A が画像・動画とマークダウンで投稿し、B がリアクションとスレッドで返す', async () => {
    await openRoom(a, '# talk')
    await openRoom(b, '# talk')
    await a.getByLabel('ファイルを選ぶ').setInputFiles([
      { name: '図.png', mimeType: 'image/png', buffer: await draw(a, 'image/png') },
      { name: '動き.webm', mimeType: 'video/webm', buffer: await draw(a, 'video/webm') },
    ])
    await input(a).fill('**案**です')
    await expect(a.getByRole('button', { name: '送信' })).toBeEnabled()
    await a.getByRole('button', { name: '送信' }).click()
    const received = post(b, '案です')
    await expect(received.locator('strong')).toHaveText('案')
    const image = received.getByRole('img', { name: '図.png' })
    await expect.poll(() => image.evaluate((e: HTMLImageElement) => e.naturalWidth)).toBe(640)
    const video = received.locator('video')
    await expect.poll(() => video.evaluate((e: HTMLVideoElement) => e.videoWidth)).toBe(640)
    await received.hover()
    await received.getByRole('button', { name: 'リアクション' }).click()
    await received.getByRole('group').getByRole('button', { name: '👍' }).click()
    await expect(post(a, '案です').getByRole('button', { name: '👍 1人' })).toBeVisible()
    await received.hover()
    await received.getByRole('button', { name: '返信する' }).click()
    await b.getByRole('textbox', { name: '返信を入力' }).fill('進めましょう')
    await b.getByRole('textbox', { name: '返信を入力' }).press('Enter')
    await post(a, '案です').getByRole('button', { name: '返信 1件' }).click()
    await expect(post(a, '進めましょう', '返信')).toBeVisible()
  })

  await test.step('UC-07 B が別の場所を見ている間にメンションされ、一覧から開いて読む', async () => {
    await separate()
    await openRoom(b, '# general')
    await openRoom(a, '# talk')
    await say(a, `@${bPerson.username} 確認をお願いします`)
    await expect(activity(b)).toHaveAccessibleName(/未読 1件$/)
    await activity(b).click()
    await b
      .getByRole('list', { name: 'メンションと返信' })
      .getByRole('link', { name: /未読.*メンション・# talk/ })
      .click()
    await expect(post(b, '確認をお願いします')).toBeInViewport()
    await expect(activity(b)).not.toHaveAccessibleName(/未読/)
  })

  await test.step('UC-08 B が編集・削除し、A が他人の不適切な投稿を消す', async () => {
    const remove = async (page: Page, body: string) => {
      await post(page, body).hover()
      await post(page, body).getByRole('button', { name: '削除' }).click()
      await page
        .getByRole('dialog', { name: '投稿を削除' })
        .getByRole('button', { name: '削除する' })
        .click()
    }
    await say(b, '書き間違い')
    await post(b, '書き間違い').hover()
    await post(b, '書き間違い').getByRole('button', { name: '編集' }).click()
    const editor = b.getByRole('textbox', { name: 'メッセージを編集' })
    await editor.fill('見積もりは来週です')
    await editor.press('Enter')
    await expect(post(a, '見積もりは来週です')).toContainText('（編集済み）')
    await say(b, '取り消す投稿')
    await expect(post(a, '取り消す投稿')).toHaveCount(1)
    await remove(b, '取り消す投稿')
    await expect(post(a, '取り消す投稿')).toHaveCount(0)
    await say(b, '不適切な投稿')
    await expect(post(a, '不適切な投稿')).toHaveCount(1)
    await remove(a, '不適切な投稿')
    await expect(post(b, '不適切な投稿')).toHaveCount(0)
  })

  await test.step('UC-09 B が検索し、人と日付で絞り込んで開き、前後を読む', async () => {
    await b.getByRole('link', { name: '検索', exact: true }).click()
    await b.getByRole('searchbox', { name: '探す言葉' }).fill('見')
    const today = await b.evaluate(() => new Date().toLocaleDateString('sv-SE'))
    await b.getByLabel('始まりの日').fill(today)
    await b.getByLabel('終わりの日').fill(today)
    await b.getByRole('button', { name: '検索', exact: true }).click()
    await expect(b.getByRole('status')).toHaveText('3件')
    await b.getByRole('combobox', { name: '投稿した人' }).selectOption({ label: 'エー' })
    await b.getByRole('button', { name: '検索', exact: true }).click()
    await expect(b.getByRole('status')).toHaveText('1件')
    await b.getByRole('list', { name: '検索の結果' }).getByRole('link').click()
    await expect(log(b).locator('[data-highlight]')).toContainText('見えますか')
    await expect(post(b, '見積もりは来週です')).toBeVisible()
  })

  await test.step('UC-10 B の通信が切れている間に会話が進み、つながると追いつく', async () => {
    await input(b).fill('書きかけ')
    await bPerson.socket.cut()
    await say(a, '切れている間の話')
    await expect(post(b, '切れている間の話')).toHaveCount(0)
    bPerson.socket.restore()
    await expect(b.getByText(OFFLINE)).toBeHidden({ timeout: 15_000 })
    await expect(post(b, '切れている間の話')).toHaveCount(1, { timeout: 10_000 })
    await expect(input(b)).toHaveValue('書きかけ')
    await input(b).fill('')
  })

  await test.step('UC-11 A が名前と公開の範囲を変え、B を外し、最後に削除する', async () => {
    await separate()
    await openRoom(b, '# talk')
    await a.getByRole('button', { name: '# talk', exact: true }).click()
    await details(a).getByRole('button', { name: '編集' }).click()
    await details(a).getByLabel('名前').fill('talk2')
    await details(a).getByRole('button', { name: '保存' }).click()
    await expect(heading(b, '# talk2')).toBeVisible()
    await details(a).getByRole('button', { name: 'プライベートにする' }).click()
    await a
      .getByRole('dialog', { name: 'プライベートにする' })
      .getByRole('button', { name: 'プライベートにする' })
      .click()
    await expect(heading(b, '🔒 talk2')).toBeVisible()
    await details(a).getByRole('button', { name: 'ビー を外す' }).click()
    await a
      .getByRole('dialog', { name: 'チャンネルから外す' })
      .getByRole('button', { name: '外す' })
      .click()
    await expect(b.getByText('talk2から外されました')).toBeVisible()
    await expect(heading(b, '# general')).toBeVisible()
    await details(a).getByRole('button', { name: 'チャンネルを削除する' }).click()
    await a
      .getByRole('dialog', { name: 'チャンネルを削除する' })
      .getByRole('button', { name: '削除する' })
      .click()
    await expect(heading(a, '# general')).toBeVisible()
    await expect(sidebar(a).getByRole('link', { name: /talk2/ })).toHaveCount(0)
  })

  await test.step('UC-12 B がうるさいチャンネルをミュートする', async () => {
    await b.getByRole('button', { name: '# general', exact: true }).click()
    await details(b).getByRole('button', { name: 'ミュートする' }).click()
    await expect(details(b).getByRole('button', { name: 'ミュートを解除する' })).toBeVisible()
    await details(b).getByRole('button', { name: '閉じる' }).click()
    await openRoom(b, '🔒 plan')
    await say(a, 'にぎやかな話')
    // 次の投稿の知らせが出たとき、前の投稿も届いている
    await say(a, `@${bPerson.username} これは見てください`)
    await expect(sidebar(b).getByRole('link', { name: /# general/ })).toHaveAccessibleName(
      /^# general\s*（ミュート中）\s*メンション 1件$/,
    )
  })

  await test.step('UC-13 A が B をキックし、B の画面がすぐ切り替わる。前のリンクでは戻れない', async () => {
    await separate()
    await sidebar(a).getByRole('link', { name: 'メンバー', exact: true }).click()
    await a.getByRole('button', { name: 'ビー をキック' }).click()
    await a.getByRole('dialog').getByRole('button', { name: 'キックする' }).click()
    await expect(b.getByText('受け入れ 開発から退出させられました')).toBeVisible()
    await expectNoWorkspace(b)
    await b.goto(link)
    await expect(b.getByText(/この招待リンクは使えません/)).toBeVisible()
    await expect(b.getByRole('button', { name: '参加する' })).toBeHidden()
  })

  await test.step('UC-14 A が2つ目を作って切り替え、C を招待して会話し、C に譲渡して退出する', async () => {
    const list = a.getByRole('list', { name: 'ワークスペース' })
    await switcher(a).click()
    await list.getByRole('button', { name: 'ワークスペースを作る' }).click()
    await createWorkspace(a, '受け入れ 営業')
    for (const name of ['受け入れ 開発', '受け入れ 営業']) {
      await switcher(a).click()
      await list.getByRole('link', { name }).click()
      await expect(switcher(a)).toContainText(name)
    }
    await c.goto(await issueInvite(a))
    await c.getByRole('button', { name: '参加する' }).click()
    await expect(switcher(c)).toContainText('受け入れ 営業')
    await expect(heading(c, '# general')).toBeVisible()
    await openRoom(a, '# general')
    await say(a, '営業のことを頼みます')
    await say(c, '引き受けます')
    await expect(post(a, '引き受けます')).toBeVisible()

    await openWorkspaceSettings(a)
    const transfer = a.getByRole('region', { name: 'オーナーの譲渡' })
    await transfer
      .getByLabel('新しいオーナー')
      .selectOption({ label: `シー（@${cPerson.username}）` })
    await transfer.getByRole('button', { name: '譲渡する' }).click()
    await a
      .getByRole('dialog', { name: 'オーナーを譲渡する' })
      .getByRole('button', { name: '譲渡する' })
      .click()
    await a.getByRole('button', { name: '退出する' }).click()
    await a
      .getByRole('dialog', { name: 'ワークスペースから退出する' })
      .getByRole('button', { name: '退出する' })
      .click()
    await expect(switcher(a)).toContainText('受け入れ 開発')
  })

  await test.step('UC-15 A がパスワードを変え、1つ目を削除してから退会する。2つ目の投稿は残る', async () => {
    const elsewhere = await browser.newContext()
    const other = await elsewhere.newPage()
    await logIn(other, aName, PASSWORD)
    await expect(heading(other, '# general')).toBeVisible()
    await openFromMeMenu(a, 'アカウントの設定')
    const password = a.getByRole('region', { name: 'パスワードの変更' })
    await password.getByLabel('今のパスワード', { exact: true }).fill(PASSWORD)
    await password.getByLabel('新しいパスワード', { exact: true }).fill(NEW_PASSWORD)
    await password.getByRole('button', { name: 'パスワードを変える' }).click()
    await expect(a.getByRole('status')).toContainText('ほかのブラウザはログアウトしました')
    await other.reload()
    await expect(heading(other, 'ログイン')).toBeVisible()
    await elsewhere.close()

    const withdraw = a.getByRole('region', { name: '退会' })
    await withdraw.getByRole('link', { name: '受け入れ 開発' }).click()
    const remove = a.getByRole('region', { name: '削除' })
    await remove.getByLabel('ワークスペースの名前').fill('受け入れ 開発')
    await remove.getByRole('button', { name: '削除する' }).click()
    await expectNoWorkspace(a)
    await openFromMeMenu(a, 'アカウントの設定')
    await withdraw.getByLabel('今のパスワード', { exact: true }).fill(NEW_PASSWORD)
    await withdraw.getByRole('button', { name: '退会する' }).click()
    await expect(a.getByRole('status')).toHaveText('退会しました。ご利用ありがとうございました')

    await c.reload()
    await expect(post(c, '営業のことを頼みます')).toContainText('退会したユーザー')
    await expect(post(c, '引き受けます')).toContainText('シー')
  })

  await test.step('UC-16 パスワードを5回間違え、しばらくログインできなくなる', async () => {
    const elsewhere = await browser.newContext()
    const other = await elsewhere.newPage()
    for (let i = 0; i < 5; i++) {
      await logIn(other, bPerson.username, `wrong password ${i}`)
      await expect(other.getByRole('alert')).toHaveText('ユーザーID かパスワードが違います')
    }
    await logIn(other, bPerson.username, PASSWORD)
    await expect(other.getByRole('alert')).toContainText('ログインを止めています')
    await elsewhere.close()
  })

  await bPerson.context.close()
  await cPerson.context.close()
})
