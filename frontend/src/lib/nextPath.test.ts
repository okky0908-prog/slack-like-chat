import { expect, test } from 'vitest'
import { safeNext, withNext } from './nextPath'

// 戻り先は、このアプリの中の URL だけにする（docs/screens.md 2.1。外のサイトへ飛ばされないように）
test.each([
  ['/w/1/c/2', '/w/1/c/2'],
  ['/?tab=a#x', '/?tab=a#x'],
  [null, '/'],
  ['', '/'],
  ['https://evil.example/', '/'],
  ['//evil.example/', '/'],
  ['/\\evil.example/', '/'],
  ['javascript:alert(1)', '/'],
  // ブラウザは URL の中のタブ・改行を取り除くので、取り除いたあとで別のサイトになるものも断る
  ['/\t/evil.example/', '/'],
  ['/\n/evil.example/', '/'],
])('戻り先「%s」→「%s」', (raw, expected) => {
  expect(safeNext(raw)).toBe(expected)
})

test('戻り先があれば_リンクに付けて覚えておく', () => {
  expect(withNext('/signup', '/w/1?x=1')).toBe('/signup?next=%2Fw%2F1%3Fx%3D1')
  expect(withNext('/signup', '/')).toBe('/signup')
})
