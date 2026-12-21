import { ApiError } from './api/client'

/*
 * 画面に出す文言。API は code だけを返し、文は画面の側で用意する（docs/api.md 1.1）
 */

const FIELD_MESSAGES: Record<string, Record<string, string>> = {
  username: {
    REQUIRED: 'ユーザーID を入れてください',
    TOO_SHORT: 'ユーザーID は4文字以上にしてください',
    TOO_LONG: 'ユーザーID は20文字以内にしてください',
    INVALID_FORMAT: 'ユーザーID に使えるのは、半角の英数字と _ だけです',
  },
  password: {
    REQUIRED: 'パスワードを入れてください',
    TOO_SHORT: 'パスワードは8文字以上にしてください',
    TOO_LONG: 'パスワードは72文字以内にしてください',
    TOO_MANY_BYTES: 'パスワードが長すぎます。全角の文字は1文字を3文字分として、72文字分までです',
  },
  displayName: {
    REQUIRED: '表示名を入れてください',
    TOO_LONG: '表示名は30文字以内にしてください',
    INVALID_FORMAT: '表示名に改行や、文字の向きを変える記号は使えません',
  },
  statusText: {
    TOO_LONG: 'ステータスは100文字以内にしてください',
    INVALID_FORMAT: 'ステータスに改行や、文字の向きを変える記号は使えません',
  },
  file: {
    REQUIRED: '画像のファイルを選んでください',
    TOO_LARGE: 'アバターは5MB までにしてください',
    UNSUPPORTED_TYPE: 'アバターにできるのは JPEG・PNG・WebP の画像だけです',
  },
}

/** 項目ごとの入力の違反の文言。知らない理由（サーバーが先に足した、など）でも、何か出す */
export function fieldErrorMessage(field: string, code: string): string {
  return FIELD_MESSAGES[field]?.[code] ?? '入力を確かめてください'
}

/** 入力の違反（400 VALIDATION_ERROR）を、項目ごとの文言にする。ほかの失敗なら空 */
export function fieldErrorMessages(error: unknown): Record<string, string> {
  if (!(error instanceof ApiError) || error.code !== 'VALIDATION_ERROR') {
    return {}
  }
  return Object.fromEntries(
    error.fieldErrors.map((e) => [e.field, fieldErrorMessage(e.field, e.code)]),
  )
}

export const NETWORK_ERROR_MESSAGE = '通信に失敗しました。もう一度お試しください'

/** 失敗の文言。入力の違反（項目ごとに出す）のほか */
export function errorMessage(error: unknown): string {
  if (!(error instanceof ApiError)) {
    return NETWORK_ERROR_MESSAGE
  }
  switch (error.code) {
    case 'BAD_CREDENTIALS':
      // どちらが違うかは教えない（AC-F02-2）
      return 'ユーザーID かパスワードが違います'
    case 'LOGIN_LOCKED': {
      const prefix = 'パスワードを何度も間違えたため、このユーザーID のログインを止めています。'
      return error.retryAfterSeconds === null
        ? `${prefix}しばらくしてから試してください`
        : `${prefix}あと${Math.ceil(error.retryAfterSeconds / 60)}分で試せます`
    }
    case 'UNAVAILABLE':
      return 'しばらくしてからやり直してください'
    default:
      return NETWORK_ERROR_MESSAGE
  }
}
