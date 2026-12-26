/** 本文の上限（docs/features.md F-30） */
export const BODY_MAX = 4000

export type BodyError = 'REQUIRED' | 'TOO_LONG'

// 空白・改行・見えない文字（ゼロ幅スペースなど）だけなら、入っていないとみなす。サーバーの TextRules と同じ
const INVISIBLE_ONLY = /^[\s\p{Z}\p{Cf}]*$/u

/** 文字数。サーバーと同じく、絵文字も1文字と数える */
export function bodyLength(body: string): number {
  return [...body].length
}

/** 送れない理由。送れるなら null */
export function bodyError(body: string): BodyError | null {
  if (INVISIBLE_ONLY.test(body)) {
    return 'REQUIRED'
  }
  return bodyLength(body) > BODY_MAX ? 'TOO_LONG' : null
}
