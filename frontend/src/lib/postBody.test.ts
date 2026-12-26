import { expect, test } from 'vitest'
import { bodyError, bodyLength } from './postBody'

// 本文の決まり（docs/features.md F-30）。サーバーの PostRules・TextRules と同じ判定にする

test.each([
  { name: '空', body: '', error: 'REQUIRED' },
  { name: '空白と改行だけ', body: ' 　\n\t', error: 'REQUIRED' },
  { name: '見えない文字だけ', body: '\u200b\u2060\ufeff', error: 'REQUIRED' },
  { name: '1文字', body: 'a', error: null },
  { name: '前後に空白のある文', body: ' a ', error: null },
  { name: '4,000文字', body: 'あ'.repeat(4000), error: null },
  { name: '4,001文字', body: 'あ'.repeat(4001), error: 'TOO_LONG' },
  { name: '絵文字4,000個', body: '😀'.repeat(4000), error: null },
  { name: '絵文字4,001個', body: '😀'.repeat(4001), error: 'TOO_LONG' },
  { name: '空白だけの4,001文字', body: ' '.repeat(4001), error: 'REQUIRED' },
])('AC-F30-2 $name → $error', ({ body, error }) => {
  expect(bodyError(body)).toBe(error)
})

test('文字数は_絵文字も1文字と数える', () => {
  expect(bodyLength('a😀あ')).toBe(3)
})
