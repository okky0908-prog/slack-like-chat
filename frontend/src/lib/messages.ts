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
}

/** 項目ごとの入力の違反の文言。知らない理由（サーバーが先に足した、など）でも、何か出す */
export function fieldErrorMessage(field: string, code: string): string {
  return FIELD_MESSAGES[field]?.[code] ?? '入力を確かめてください'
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
