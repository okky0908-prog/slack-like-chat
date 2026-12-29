import { expect, test, type Page } from '@playwright/test'
import { expectAccessibleScreen } from './support/checks.ts'
import { team } from './support/team.ts'

// 画像・動画の添付（docs/features.md F-35）。S3 の代わりの LocalStack へ、本物のブラウザから送る

const log = (page: Page) => page.getByRole('log', { name: '投稿' })
const input = (page: Page) => page.getByRole('textbox', { name: 'メッセージを入力' })
const send = (page: Page) => page.getByRole('button', { name: '送信' })

/** ブラウザで絵を描いて、本物の画像と動画を作る */
async function draw(page: Page, type: 'image/png' | 'video/webm') {
  const base64 = await page.evaluate(async (mime) => {
    const canvas = document.createElement('canvas')
    canvas.width = 640
    canvas.height = 480
    const context = canvas.getContext('2d')!
    const paint = (n: number) => {
      context.fillStyle = `hsl(${n * 40} 80% 50%)`
      context.fillRect(0, 0, 640, 480)
    }
    paint(1)
    let blob: Blob
    if (mime === 'image/png') {
      blob = await new Promise((resolve) => canvas.toBlob((b) => resolve(b!), mime))
    } else {
      const recorder = new MediaRecorder(canvas.captureStream(20), { mimeType: mime })
      const chunks: Blob[] = []
      recorder.ondataavailable = (event) => chunks.push(event.data)
      const stopped = new Promise((resolve) => (recorder.onstop = resolve))
      recorder.start()
      for (let n = 0; n < 10; n++) {
        paint(n)
        await new Promise((resolve) => requestAnimationFrame(resolve))
      }
      recorder.stop()
      await stopped
      blob = new Blob(chunks, { type: mime })
    }
    const bytes = new Uint8Array(await blob.arrayBuffer())
    return btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join(''))
  }, type)
  return Buffer.from(base64, 'base64')
}

test('AC-F35-1 AC-F35-3 画像と動画を付けて本文なしで送ると_相手が見られて再生でき_偽物は付けられない', async ({
  page,
  browser,
}) => {
  const { guest, context } = await team(page, browser, '添付の確認')
  try {
    const png = await draw(page, 'image/png')
    const picker = page.getByLabel('ファイルを選ぶ')
    await picker.setInputFiles([
      { name: '図.png', mimeType: 'image/png', buffer: png },
      { name: '動き.webm', mimeType: 'video/webm', buffer: await draw(page, 'video/webm') },
      { name: '偽物.png', mimeType: 'image/png', buffer: Buffer.from('<script>alert(1)</script>') },
    ])
    await expect(page.getByText('中身が、名前の形式と違います')).toBeVisible()
    await expect(send(page)).toBeDisabled()
    await expectAccessibleScreen(page)
    await page.getByRole('button', { name: '偽物.png を取り消す' }).click()
    await expect(send(page)).toBeEnabled()
    await input(page).press('Enter')

    // 相手に再読み込みなしで届き、本当に表示・再生できる
    const image = log(guest).getByRole('img', { name: '図.png' })
    await expect.poll(() => image.evaluate((e: HTMLImageElement) => e.naturalWidth)).toBe(640)
    const video = log(guest).getByLabel('動き.webm')
    await expect.poll(() => video.evaluate((e: HTMLVideoElement) => e.videoWidth)).toBe(640)
    expect(await video.evaluate((e: HTMLVideoElement) => e.paused)).toBe(true)
    await video.evaluate((e: HTMLVideoElement) => {
      e.muted = true
      return e.play()
    })
    await expectAccessibleScreen(guest)

    // 大きく見る（D-06）。Esc で閉じて、押したボタンへ戻る
    const open = log(guest).getByRole('button', { name: '図.png を大きく見る' })
    await open.click()
    const dialog = guest.getByRole('dialog', { name: '図.png' })
    await expect(dialog.getByRole('img', { name: '図.png' })).toBeInViewport({ ratio: 1 })
    await expectAccessibleScreen(guest)
    await guest.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    await expect(open).toBeFocused()

    // 消すと、相手の画面からも消える
    await log(page).getByRole('article').hover()
    await log(page).getByRole('button', { name: '削除' }).click()
    await page.getByRole('dialog').getByRole('button', { name: '削除する' }).click()
    await expect(image).toBeHidden()
  } finally {
    await context.close()
  }
})

test('AC-F35-5 送信に失敗した添付だけを送り直せ_ファイルを置いても付けられる', async ({
  page,
  browser,
}) => {
  const { guest, context } = await team(page, browser, '送り直しの確認')
  try {
    const png = (await draw(page, 'image/png')).toString('base64')
    let broken = true
    // 手元は LocalStack、AWS では S3
    await page.route(/^https?:\/\/(localhost:4566|[^/]+\.amazonaws\.com)\//, (route) =>
      broken && route.request().method() === 'PUT' ? route.abort() : route.continue(),
    )
    const dropped = await page.evaluateHandle((data) => {
      const transfer = new DataTransfer()
      const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0))
      transfer.items.add(new File([bytes], '置いた.png', { type: 'image/png' }))
      return transfer
    }, png)
    await log(page).dispatchEvent('drop', { dataTransfer: dropped })
    await input(page).fill('資料です')
    await expect(page.getByText('送れませんでした')).toBeVisible()
    await expect(send(page)).toBeDisabled()

    broken = false
    await page.getByRole('button', { name: '置いた.png を送り直す' }).click()
    await expect(send(page)).toBeEnabled()
    await send(page).click()

    await expect(log(guest).getByText('資料です')).toBeVisible()
    await expect(log(guest).getByRole('img', { name: '置いた.png' })).toBeVisible()
  } finally {
    await context.close()
  }
})

test('UC-06 A が画像とマークダウンで投稿し_B がリアクションとスレッドで返す', async ({
  page,
  browser,
}) => {
  const { guest, context } = await team(page, browser, 'ユースケース6')
  try {
    await page.getByLabel('ファイルを選ぶ').setInputFiles({
      name: '図.png',
      mimeType: 'image/png',
      buffer: await draw(page, 'image/png'),
    })
    await input(page).fill('**案**です')
    await expect(send(page)).toBeEnabled()
    await send(page).click()

    const received = log(guest).getByRole('article')
    await expect(received.locator('strong')).toHaveText('案')
    await expect(received.getByRole('img', { name: '図.png' })).toBeVisible()
    await received.hover()
    await received.getByRole('button', { name: 'リアクション' }).click()
    await received.getByRole('group').getByRole('button', { name: '👍' }).click()
    await received.hover()
    await received.getByRole('button', { name: '返信する' }).click()
    await guest.getByRole('textbox', { name: '返信を入力' }).fill('進めましょう')
    await guest.getByRole('textbox', { name: '返信を入力' }).press('Enter')

    await expect(log(page).getByRole('button', { name: '👍 1人' })).toBeVisible()
    await log(page).getByRole('button', { name: '返信 1件' }).click()
    await expect(page.getByRole('log', { name: '返信' }).getByText('進めましょう')).toBeVisible()
  } finally {
    await context.close()
  }
})
