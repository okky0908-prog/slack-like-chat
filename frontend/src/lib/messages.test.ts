import { expect, test } from 'vitest'
import { ApiError } from './api/client'
import { errorMessage, fieldErrorMessage } from './messages'

test.each([
  ['username', 'REQUIRED', 'ユーザーID を入れてください'],
  ['username', 'TOO_SHORT', 'ユーザーID は4文字以上にしてください'],
  ['username', 'TOO_LONG', 'ユーザーID は20文字以内にしてください'],
  ['username', 'INVALID_FORMAT', 'ユーザーID に使えるのは、半角の英数字と _ だけです'],
  ['password', 'REQUIRED', 'パスワードを入れてください'],
  ['password', 'TOO_SHORT', 'パスワードは8文字以上にしてください'],
  ['password', 'TOO_LONG', 'パスワードは72文字以内にしてください'],
  [
    'password',
    'TOO_MANY_BYTES',
    'パスワードが長すぎます。全角の文字は1文字を3文字分として、72文字分までです',
  ],
  ['password', 'SOMETHING_NEW', '入力を確かめてください'],
])('項目 %s の理由 %s →「%s」', (field, code, message) => {
  expect(fieldErrorMessage(field, code)).toBe(message)
})

test.each([
  [new ApiError(401, 'BAD_CREDENTIALS'), 'ユーザーID かパスワードが違います'],
  [
    new ApiError(429, 'LOGIN_LOCKED', [], 61),
    'パスワードを何度も間違えたため、このユーザーID のログインを止めています。あと2分で試せます',
  ],
  [
    new ApiError(429, 'LOGIN_LOCKED', [], null),
    'パスワードを何度も間違えたため、このユーザーID のログインを止めています。しばらくしてから試してください',
  ],
  [new ApiError(503, 'UNAVAILABLE'), 'しばらくしてからやり直してください'],
  [new ApiError(0, 'NETWORK_ERROR'), '通信に失敗しました。もう一度お試しください'],
  [new Error('想定外'), '通信に失敗しました。もう一度お試しください'],
])('失敗 %s →「%s」', (error, message) => {
  expect(errorMessage(error)).toBe(message)
})
