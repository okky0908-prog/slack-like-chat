import { expect, test } from '@playwright/test'
import { expectAccessibleScreen } from './support/checks.ts'

// 段階0 の仮の画面。ログインの画面（S-01）ができたら、このテストを置き換える（段階1 の3本目）
test('トップの画面が開き_axeの違反がなく_幅320pxで横スクロールが出ない', async ({ page }) => {
  await page.goto('/')

  await expect(page.getByRole('heading', { level: 1, name: 'Slack風チャット' })).toBeVisible()
  await expectAccessibleScreen(page)
})
