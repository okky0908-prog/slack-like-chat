import { expect, test, type Page } from '@playwright/test'
import { signUp } from './support/accounts.ts'
import { expectAccessibleScreen } from './support/checks.ts'

/** 1×1 の PNG。後ろに付けた余りは、ブラウザが読み飛ばす */
const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
)

/** 決めた大きさの、本物の PNG（振り分け役の本文の上限を確かめるため、大きさを選べるようにする） */
function pngOf(bytes: number) {
  return Buffer.concat([TINY_PNG, Buffer.alloc(bytes - TINY_PNG.length)])
}

function avatar(page: Page) {
  return page.getByTestId('avatar')
}

test('S-30 プロフィールの設定の画面は_axeの違反がなく_幅320pxで横スクロールが出ない', async ({
  page,
}) => {
  await signUp(page)
  await page.getByRole('link', { name: 'プロフィールの設定' }).click()

  await expect(page.getByRole('heading', { level: 1, name: 'プロフィールの設定' })).toBeVisible()
  await expectAccessibleScreen(page)
})

test('AC-F03-2 表示名とステータスを保存すると_開き直しても残る', async ({ page }) => {
  await signUp(page)
  await page.goto('/settings/profile')

  await page.getByLabel('表示名').fill('E2E の人')
  await page.getByLabel('ステータス').fill('🏖️ 休み中')
  await page.getByRole('button', { name: '保存' }).click()
  await expect(page.getByRole('status')).toHaveText('保存しました')

  await page.reload()
  await expect(page.getByLabel('表示名')).toHaveValue('E2E の人')
  await expect(page.getByLabel('ステータス')).toHaveValue('🏖️ 休み中')
  await expect(avatar(page)).toHaveText('E')
})

test('AC-F03-2 AC-F03-3 AC-F03-4 1MBを超える画像を振り分け役を通して送ると表示され_外すと1文字目に戻る', async ({
  page,
}) => {
  const username = await signUp(page)
  await page.goto('/settings/profile')
  const file = page.getByLabel('アバターの画像を選ぶ')

  // 拡張子だけを画像にしたファイルは断られる
  await file.setInputFiles({
    name: 'memo.png',
    mimeType: 'image/png',
    buffer: Buffer.from('ただの文'),
  })
  await expect(page.getByRole('alert').filter({ hasText: 'JPEG・PNG・WebP' })).toBeVisible()
  await expect(avatar(page)).toHaveText(username[0])

  // 振り分け役の本文の既定の上限（1MB）を超える大きさ。S3 の転送先（LocalStack）から画像が読めるまで確かめる
  await file.setInputFiles({
    name: 'face.png',
    mimeType: 'image/png',
    buffer: pngOf(2 * 1024 * 1024),
  })
  const image = avatar(page).locator('img')
  await expect(image).toHaveAttribute('src', /^\/api\/users\/\d+\/avatar\?v=/)
  await expect
    .poll(() => image.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth))
    .toBe(1)

  // 開き直しても残る
  await page.reload()
  await expect.poll(() => image.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(1)

  await page.getByRole('button', { name: 'アバターを外す' }).click()
  await expect(avatar(page)).toHaveText(username[0])
  await expect(page.getByRole('button', { name: 'アバターを外す' })).toBeHidden()
})
