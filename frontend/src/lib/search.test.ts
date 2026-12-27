import { describe, expect, test } from 'vitest'
import { apiQuery, excerpt, hasCondition, readConditions } from './search'

// 検索の条件と、結果の見せ方（docs/screens.md S-25、docs/features.md F-38・F-43）

const conditions = (query: string) => readConditions(new URLSearchParams(query))

describe('条件', () => {
  test('URL から読み_前後の空白を除く', () => {
    expect(conditions('q=+見積 API+&from=2&in=70&after=2026-12-01&before=2026-12-18')).toEqual({
      q: '見積 API',
      from: '2',
      in: '70',
      after: '2026-12-01',
      before: '2026-12-18',
    })
  })

  test('読めない値は_ないものとして扱う', () => {
    const none = { q: '', from: '', in: '', after: '', before: '' }
    expect(conditions('from=a&in=-1&after=2026-02-30&before=x')).toEqual(none)
    expect(conditions('')).toEqual(none)
    expect(hasCondition(none)).toBe(false)
    expect(hasCondition({ ...none, before: '2026-12-01' })).toBe(true)
  })

  test('AC-F43-2 日付は_見ている人の時間帯の_始まりの日の0時と_終わりの日の翌日の0時にして送る', () => {
    const sent = apiQuery(conditions('q=100%25&after=2026-12-01&before=2026-12-31'))
    expect(Object.fromEntries(new URLSearchParams(sent))).toEqual({
      q: '100%',
      after: '2026-11-30T15:00:00.000Z',
      before: '2026-12-31T15:00:00.000Z',
    })
    expect(apiQuery(conditions('from=2'), 340)).toBe('from=2&olderThan=340')
  })
})

describe('結果の本文', () => {
  const marked = (body: string, q: string) =>
    excerpt(body, q)
      .map((part) => (part.hit ? `[${part.text}]` : part.text))
      .join('')

  test('一致した語を_大文字と小文字を区別せず_すべて目立たせる', () => {
    expect(marked('APIの見積もりとapi', '見積　api')).toBe('[API]の[見積]もりと[api]')
  })

  test('記号も_ただの文字として探す', () => {
    expect(marked('a.b と axb と 100%', 'a.b 100%')).toBe('[a.b] と axb と [100%]')
  })

  test('長ければ_最初に一致した語のまわりを切り出し_改行は空白にする', () => {
    const body = `${'あ'.repeat(200)}\n見積もり${'い'.repeat(300)}`
    const shown = marked(body, '見積')
    expect(shown).toMatch(/^…あ+ \[見積\]もりい+…$/)
    expect(shown.length).toBeLessThan(170)
  })

  test('言葉がないか_一致しなければ_初めから出す', () => {
    expect(marked('短い本文', '')).toBe('短い本文')
    expect(marked('あ'.repeat(200), 'ない')).toMatch(/^あ+…$/)
  })

  test('絵文字を途中で切らない', () => {
    expect(marked(`a${'😀'.repeat(200)}`, '')).toMatch(/^a😀+…$/u)
    expect(marked(`${'😀'.repeat(100)}a見積も${'😀'.repeat(200)}`, '見積も')).toMatch(
      /^…😀+a\[見積も\]😀+…$/u,
    )
  })
})
