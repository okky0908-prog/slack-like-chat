import { expect, test, type Page } from '@playwright/test'
import { expectAccessibleScreen } from './support/checks.ts'
import { call, team } from './support/team.ts'

// 本文の記法とメンション（docs/features.md F-34・F-37）

const bodies = (page: Page) => page.getByRole('log', { name: '投稿' }).getByTestId('post-body')
const input = (page: Page) => page.getByRole('textbox', { name: 'メッセージを入力' })

/** 1行ずつ打つと Enter で送られるので、貼り付けと同じように入れる */
async function send(page: Page, body: string) {
  await input(page).fill(body)
  await input(page).press('Enter')
}

test('AC-F34-1 AC-F34-2 AC-F34-3 N-45 記法が使え_危険な HTML とリンクは動かず_外の画像は読み込まない', async ({
  page,
  browser,
}) => {
  const { guest, context } = await team(page, browser, '記法の確認')
  try {
    const problems: string[] = []
    const outside: string[] = []
    guest.on('dialog', (dialog) => {
      problems.push(dialog.message())
      void dialog.dismiss()
    })
    guest.on('request', (request) => {
      if (request.url().includes('outside.example')) {
        outside.push(request.url())
      }
    })

    await send(
      page,
      [
        '<script>alert(1)</script>',
        '',
        '<img src="https://outside.example/a.png" onerror="alert(2)">',
        '',
        '[押す](javascript:alert(3))',
        '',
        '![猫](https://outside.example/b.png)',
      ].join('\n'),
    )
    const danger = bodies(guest).first()
    await expect(danger).toContainText('<script>alert(1)</script>')
    await expect(danger).toContainText('onerror="alert(2)"')
    await expect(danger.locator('script, img')).toHaveCount(0)
    await expect(danger.getByRole('link')).toHaveCount(1)
    await expect(danger.getByRole('link', { name: '画像：猫' })).toHaveAttribute(
      'rel',
      'noopener noreferrer',
    )
    await danger.getByText('押す').click()

    await send(
      page,
      [
        '# 予定',
        '**太字** と `コード`',
        '- [x] 済んだこと',
        '- [ ] これから',
        '',
        `|${'とても長い見出しの列|'.repeat(8)}`,
        `|${'-|'.repeat(8)}`,
        `|${'値|'.repeat(8)}`,
        '',
        '```',
        'const long = ' + 'x'.repeat(300),
        '```',
      ].join('\n'),
    )
    const rich = bodies(guest).nth(1)
    await expect(rich.getByRole('heading', { name: '予定' })).toBeVisible()
    await expect(rich.getByRole('img', { name: '済み' })).toBeVisible()
    await expectAccessibleScreen(guest)

    // 幅 320px でも、表とコードだけが横にスクロールする
    await guest.setViewportSize({ width: 320, height: 700 })
    const table = rich.locator('div:has(> table)')
    await expect(table).toBeVisible()
    for (const wide of [table, rich.locator('pre')]) {
      expect(await wide.evaluate((e) => e.scrollWidth > e.clientWidth)).toBe(true)
    }
    await expectAccessibleScreen(guest)
    expect(problems).toEqual([])
    expect(outside).toEqual([])
  } finally {
    await context.close()
  }
})

test('AC-F37-1 AC-F37-2 AC-F37-3 候補から選んだメンションが_相手には自分へのものとして届き_表示名を変えると表示も変わる', async ({
  page,
  browser,
}) => {
  const { guest, guestName, context } = await team(page, browser, 'メンションの確認')
  try {
    const { username } = await call(guest, 'GET', '/api/me')
    await input(page).pressSequentially(`@${username.slice(0, 3)}`)
    const list = page.getByRole('listbox', { name: 'メンションの候補' })
    await expect(list.getByRole('option')).toHaveCount(1)
    await expect(list).toBeInViewport({ ratio: 1 })
    await expectAccessibleScreen(page)
    await input(page).press('Enter')
    await expect(list).toBeHidden()
    await input(page).pressSequentially('さん @nobody_99 確認お願いします')
    await input(page).press('Enter')

    const mention = bodies(guest).getByRole('button', { name: `@${guestName}` })
    await expect(mention).toHaveAttribute('data-me', 'true')
    await expect(bodies(guest)).toHaveText(`@${guestName} さん @nobody_99 確認お願いします`)
    await expect(bodies(guest).getByRole('button')).toHaveCount(1)
    await expectAccessibleScreen(guest)

    // 編集の欄でも候補が全部見え、Esc は候補だけを閉じる
    const article = page.getByRole('log', { name: '投稿' }).getByRole('article')
    await article.hover()
    await article.getByRole('button', { name: '編集' }).click()
    const editor = page.getByRole('textbox', { name: 'メッセージを編集' })
    await editor.pressSequentially(' @')
    await expect(list).toBeInViewport({ ratio: 1 })
    await editor.press('Escape')
    await expect(list).toBeHidden()
    await editor.press('Escape')
    await expect(editor).toBeHidden()

    // 相手が表示名を変えると、開いたままの画面でも変わる
    await call(guest, 'PATCH', '/api/me', { displayName: '新しい名前' })
    const renamed = bodies(page).getByRole('button', { name: '@新しい名前' })
    await expect(renamed).toBeVisible()
    await renamed.click()
    await expect(page.getByRole('dialog', { name: '新しい名前' })).toBeVisible()
  } finally {
    await context.close()
  }
})
