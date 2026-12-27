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
  currentPassword: {
    REQUIRED: '今のパスワードを入れてください',
  },
  newPassword: {
    REQUIRED: '新しいパスワードを入れてください',
    TOO_SHORT: '新しいパスワードは8文字以上にしてください',
    TOO_LONG: '新しいパスワードは72文字以内にしてください',
    TOO_MANY_BYTES:
      '新しいパスワードが長すぎます。全角の文字は1文字を3文字分として、72文字分までです',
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
  workspaceName: {
    REQUIRED: '名前を入れてください',
    TOO_LONG: '名前は50文字以内にしてください',
    INVALID_FORMAT: '名前に改行や、文字の向きを変える記号は使えません',
    // ワークスペースの削除の確認（docs/api.md 2.2）
    MISMATCH: '名前が違います',
  },
  channelName: {
    REQUIRED: '名前を入れてください',
    TOO_LONG: '名前は50文字以内にしてください',
    INVALID_FORMAT: '名前に空白・#・@ や、見えない文字は使えません',
  },
  channelDescription: {
    TOO_LONG: '説明は250文字以内にしてください',
    INVALID_FORMAT: '説明に改行や、文字の向きを変える記号は使えません',
  },
  q: {
    REQUIRED: '探す言葉を入れてください',
    TOO_LONG: '言葉は100文字以内にしてください',
    INVALID_FORMAT: '言葉に使えない文字があります',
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

/** チャンネルの名前が使われている（409 CHANNEL_NAME_TAKEN） */
export const CHANNEL_NAME_TAKEN_MESSAGE = 'その名前のチャンネルはもうあります'

/** 参加しようとしたチャンネルが、消えた・見られなくなった（404） */
export const CHANNEL_GONE_MESSAGE = 'このチャンネルはもうありません'

/** オーナーの操作が、役割が変わって断られた（403）とき */
export const NOT_OWNER_MESSAGE = 'オーナーではなくなったため、できませんでした'

/** 相手が、もうワークスペースのメンバーでない（譲渡・キックの 404） */
export const NOT_MEMBER_MESSAGE = 'その人はもうメンバーではありません'

/** DM の相手がワークスペースにいない（AC-F31-4） */
export const DM_PARTNER_LEFT_MESSAGE =
  '相手がこのワークスペースにいないため、メッセージを送れません'

/** スレッドの元の投稿が消えている（AC-F33-4） */
export const THREAD_CLOSED_MESSAGE = '元の投稿が削除されたため、返信できません'

/** スレッドがない・見られない（404） */
export const THREAD_GONE_MESSAGE = 'このスレッドはありません'

/** 投稿の編集・削除の失敗の文言。403 は、オーナーが他人の投稿を消すときだけ起きる */
export function postErrorMessage(error: unknown): string {
  if (error instanceof ApiError && error.code === 'NOT_FOUND') {
    return 'この投稿はもうありません'
  }
  if (error instanceof ApiError && error.code === 'FORBIDDEN') {
    return NOT_OWNER_MESSAGE
  }
  return errorMessage(error)
}

/** 失敗の文言。入力の違反（項目ごとに出す）のほか */
export function errorMessage(error: unknown): string {
  if (!(error instanceof ApiError)) {
    return NETWORK_ERROR_MESSAGE
  }
  switch (error.code) {
    case 'BAD_CREDENTIALS':
      // どちらが違うかは教えない（AC-F02-2）
      return 'ユーザーID かパスワードが違います'
    case 'LOGIN_LOCKED':
      return lockedMessage('このユーザーID のログイン', error)
    case 'UNAVAILABLE':
      return 'しばらくしてからやり直してください'
    default:
      return NETWORK_ERROR_MESSAGE
  }
}

/** 止めていること（AC-F05-2）と、あとどのくらいで試せるか */
function lockedMessage(what: string, error: ApiError): string {
  const prefix = `パスワードを何度も間違えたため、${what}を止めています。`
  return error.retryAfterSeconds === null
    ? `${prefix}しばらくしてから試してください`
    : `${prefix}あと${Math.ceil(error.retryAfterSeconds / 60)}分で試せます`
}

/** 今のパスワードを確かめる操作（パスワードの変更・退会）の、欄ごとの理由 */
export interface ConfirmFieldErrors {
  current?: string
  next?: string
}

/**
 * パスワードの変更・退会の失敗のうち、欄に出すもの。今のパスワードの項目の名前は、変更では currentPassword、退会では password
 */
export function confirmFieldErrors(
  error: unknown,
  currentField: 'currentPassword' | 'password',
): ConfirmFieldErrors {
  if (!(error instanceof ApiError)) {
    return {}
  }
  if (error.code === 'WRONG_PASSWORD') {
    return { current: '今のパスワードが違います' }
  }
  const fields: ConfirmFieldErrors = {}
  for (const e of error.code === 'VALIDATION_ERROR' ? error.fieldErrors : []) {
    if (e.field === currentField) {
      fields.current = fieldErrorMessage('currentPassword', e.code)
    } else if (e.field === 'newPassword') {
      fields.next = fieldErrorMessage('newPassword', e.code)
    }
  }
  return fields
}

/** パスワードの変更・退会の失敗のうち、欄に出さないもの。止めているときは、ログインも止まっていることを伝える（AC-F05-5） */
export function confirmErrorMessage(error: unknown): string {
  if (error instanceof ApiError && error.code === 'LOGIN_LOCKED') {
    return lockedMessage('ログインと、パスワードの変更・退会', error)
  }
  if (error instanceof ApiError && error.code === 'OTHER_SESSIONS_REMAIN') {
    // 変わったことを伝える。古いパスワードで送り直すと、失敗に数えられるため
    return 'パスワードは変わりましたが、ほかのブラウザをログアウトできませんでした。しばらくしてから、新しいパスワードを「今のパスワード」に入れて、もう一度変えてください'
  }
  return errorMessage(error)
}
