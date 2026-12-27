import { render } from '@testing-library/react'
import { describe, expect, test } from 'vitest'
import { renderMarkdown } from './markdown'

// 本文の記法（docs/features.md F-34・F-37）

const BOB = { userId: 2, username: 'bob_01' }

/** 表示した HTML。読めないほど複雑なら null */
function html(body: string, mentions = [BOB]) {
  const content = renderMarkdown(body, mentions)
  return content === null ? null : render(content).container.innerHTML
}

function dom(body: string, mentions = [BOB]) {
  return render(renderMarkdown(body, mentions)!).container
}

describe('AC-F34-1 使える記法', () => {
  test.each([
    { name: '太字', body: '**a**', expected: '<p><strong>a</strong></p>' },
    { name: '斜体', body: '*a*', expected: '<p><em>a</em></p>' },
    { name: '打ち消し線', body: '~~a~~', expected: '<p><del>a</del></p>' },
    { name: '1つの ~ は文字のまま', body: '10~20、30~40', expected: '<p>10~20、30~40</p>' },
    { name: '引用', body: '> a', expected: '<blockquote>\n<p>a</p>\n</blockquote>' },
    { name: '箇条書き', body: '- a', expected: '<ul>\n<li>a</li>\n</ul>' },
    { name: '番号付き', body: '2. a', expected: '<ol start="2">\n<li>a</li>\n</ol>' },
    { name: 'コード', body: '`<b>`', expected: '<p><code>&lt;b&gt;</code></p>' },
  ])('$name', ({ body, expected }) => {
    expect(html(body)).toBe(expected)
  })

  test('見出しは_画面の見出しより下の段にする', () => {
    expect(dom('# a').querySelector('h3')).toHaveTextContent('a')
    expect(dom('###### a').querySelector('h6')).toHaveTextContent('a')
  })

  test('チェックリストは_済みかどうかが読み上げでも分かる', () => {
    const boxes = [...dom('- [x] a\n- [ ] b').querySelectorAll('[role=img]')]
    expect(boxes.map((e) => e.getAttribute('aria-label'))).toEqual(['済み', '未完了'])
  })

  test('表とコードブロックは_その中だけで横にスクロールでき_キーボードで選べる', () => {
    const table = dom('|a|b|\n|-|-|\n|1|2|')
    expect(table.querySelectorAll('td')).toHaveLength(2)
    expect(table.querySelector('table')!.parentElement).toHaveAttribute('tabindex', '0')
    const code = dom('```js\nconst a = 1\n\n  b\n```').querySelector('pre')!
    expect(code).toHaveAttribute('tabindex', '0')
    expect(code.textContent).toBe('const a = 1\n\n  b\n')
  })

  test('改行は_そのまま改行になる', () => {
    expect(dom('a\nb').querySelectorAll('br')).toHaveLength(1)
    expect(dom('<div>\na\n</div>').querySelectorAll('br')).toHaveLength(2)
  })

  test('脚注の記法は使えず_書いたままの文字で出す', () => {
    expect(dom('a[^1]\n\n[^1]: b').textContent).toBe('a[^1]\n[^1]: b')
  })
})

describe('リンク', () => {
  test('http・https だけを_新しいタブで開くリンクにする', () => {
    for (const body of ['[a](https://example.com/x)', 'https://example.com/x']) {
      const link = dom(body).querySelector('a')!
      expect(link).toHaveAttribute('href', 'https://example.com/x')
      expect(link).toHaveAttribute('target', '_blank')
      expect(link).toHaveAttribute('rel', 'noopener noreferrer')
    }
  })

  test.each([
    'javascript:alert(1)',
    'JaVaScRiPt:alert(1)',
    'java&#10;script:alert(1)',
    'data:text/html,x',
    'vbscript:x',
    'mailto:a@b.co',
    '/w/1',
    '//example.com',
    '#a',
  ])('AC-F34-2 %s は_文字だけにする', (url) => {
    const container = dom(`[押す](${url})`)
    expect(container.querySelector('a')).toBeNull()
    expect(container).toHaveTextContent('押す')
  })
})

test.each([
  '<script>alert(1)</script>',
  '<img src=x onerror=alert(1)>',
  'a <b onclick="x">b</b>',
  '<svg/onload=alert(1)>',
  '<iframe src="https://example.com"></iframe>',
])('AC-F34-2 HTML は文字として出す：%s', (body) => {
  const container = dom(body)
  expect(container.textContent).toBe(body)
  expect(container.querySelector('script, img, b, svg, iframe')).toBeNull()
})

test('AC-F34-3 画像の記法は_読み込まずにリンクにする', () => {
  const container = dom('![猫](https://example.com/cat.png)')
  expect(container.querySelector('img')).toBeNull()
  expect(container.querySelector('a')).toHaveAttribute('href', 'https://example.com/cat.png')
  expect(container).toHaveTextContent('画像：猫')

  expect(dom('![](https://example.com/cat.png)')).toHaveTextContent(
    '画像：https://example.com/cat.png',
  )
  expect(dom('![x](javascript:alert(1))').querySelector('a')).toBeNull()
  // リンクの中の画像でも、リンクを入れ子にしない
  const nested = dom('[![猫](https://a.example/c.png)](https://b.example/)')
  expect(nested.querySelectorAll('a')).toHaveLength(1)
  expect(nested.querySelector('a')).toHaveAttribute('href', 'https://b.example/')
})

describe('メンション', () => {
  const mentions = (body: string) =>
    [...dom(body).querySelectorAll('user-mention')].map((e) => e.textContent)

  test('AC-F37-2 決まった人の @ユーザーID だけを_大文字でも_メンションにする', () => {
    expect(mentions('@bob_01さん、(@BOB_01) **@bob_01** @carol')).toEqual([
      '@bob_01',
      '@BOB_01',
      '@bob_01',
    ])
    expect(dom('a @bob_01 b').textContent).toBe('a @bob_01 b')
  })

  test.each([
    'mail@bob_01',
    '`@bob_01`',
    '```\n@bob_01\n```',
    '[@bob_01](https://example.com)',
    '[@bob_01](javascript:x)',
    'https://example.com/@bob_01',
    '@bob_012',
    '<div>\n@bob_01\n</div>',
  ])('AC-F37-3 メンションにしない：%s', (body) => {
    expect(mentions(body)).toEqual([])
  })
})

test.each([
  { name: '引用', body: '>'.repeat(4000) },
  { name: '箇条書き', body: '- '.repeat(1999) + 'a' },
  { name: '番号', body: '1. '.repeat(1300) + 'a' },
  { name: '太字', body: '*'.repeat(1999) + 'a' + '*'.repeat(1999) },
])('深すぎる入れ子（$name）は_落ちずに_読まないことを伝える', ({ body }) => {
  expect(html(body)).toBeNull()
})

test('行の先頭に印が並ぶだけの本文は_組み立てる前に見つける', () => {
  // 組み立ててから見つけると、1件に0.2〜0.7秒かかり、並んだ投稿で画面が固まる
  const started = performance.now()
  for (let i = 0; i < 20; i++) {
    expect(renderMarkdown('- '.repeat(1999) + 'a', [])).toBeNull()
  }
  expect(performance.now() - started).toBeLessThan(1000)
})
