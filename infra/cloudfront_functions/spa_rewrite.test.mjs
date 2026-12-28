// node --test infra/cloudfront_functions/*.test.mjs で動かす。
// CloudFront Functions は import・export を使えないので、中身を読み込んで handler を取り出す
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

const code = readFileSync(new URL('./spa_rewrite.js', import.meta.url), 'utf8')
const handler = new Function(`${code}; return handler`)()

for (const [uri, expected] of [
  ['/', '/index.html'],
  ['/login', '/index.html'],
  ['/w/12/c/34', '/index.html'],
  ['/invite/AbC_123-xyz', '/index.html'],
  ['/no-such-page', '/index.html'],
  ['/index.html', '/index.html'],
  ['/assets/index-AbC123.js', '/assets/index-AbC123.js'],
  // 途中の「.」では決めない
  ['/a.b/c', '/index.html'],
]) {
  test(`${uri} → ${expected}`, () => {
    assert.equal(handler({ request: { uri } }).uri, expected)
  })
}
