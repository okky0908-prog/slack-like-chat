import AxeBuilder from '@axe-core/playwright'
import { expect, type Page } from '@playwright/test'

/** 幅の下限（N-63） */
const NARROWEST = { width: 320, height: 640 }

/**
 * すべての画面のテストで行う共通の確かめ（docs/test-plan.md 3.3）。
 *
 * - axe で、WCAG 2.1 の A・AA の違反がない（N-61）。今の幅と、幅 320px の両方で見る（狭いときだけの配置でも違反がないように。
 *   画面ごとに「狭いときだけの配置があるか」を判断しなくて済むよう、いつも両方で見る）
 * - 幅 320px で、横スクロールが出ない（N-63。表とコードブロックの中だけの横スクロールは認めるので、ページ全体の幅だけを見る）
 *
 * 画面の幅を変えるので、確かめたあとは元の幅に戻す
 */
async function expectNoAxeViolations(page: Page, width: string) {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze()
  expect(
    results.violations.map((v) => `${v.id}: ${v.help}`),
    `axe（${width}）`,
  ).toEqual([])
}

export async function expectAccessibleScreen(page: Page) {
  await expectNoAxeViolations(page, '今の幅')

  const original = page.viewportSize()
  await page.setViewportSize(NARROWEST)
  try {
    await expect
      .poll(() =>
        page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        ),
      )
      .toBeLessThanOrEqual(0)
    await expectNoAxeViolations(page, '幅 320px')
  } finally {
    if (original !== null) {
      await page.setViewportSize(original)
    }
  }
}
