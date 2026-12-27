import { ApiError, type Attachment } from './api/client'

// 添付の決まり（docs/features.md F-35）。サーバーの AttachmentRules と同じ

export const ATTACHMENTS_MAX = 4

const MB = 1024 * 1024
const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp']
const VIDEO_TYPES = ['video/mp4', 'video/webm']

/** ファイルを選ぶ画面で、選べる形式 */
export const ACCEPT = [...IMAGE_TYPES, ...VIDEO_TYPES].join(',')

export const TOO_MANY_ATTACHMENTS_MESSAGE = `付けられるのは${ATTACHMENTS_MAX}件までです`

/** 付けられない理由。付けられるなら null。形式はブラウザが拡張子で決めたもので、中身はサーバーが確かめる */
export function fileError({ type, size }: { type: string; size: number }): string | null {
  const isImage = IMAGE_TYPES.includes(type)
  if (!isImage && !VIDEO_TYPES.includes(type)) {
    return '付けられるのは、画像（JPEG・PNG・GIF・WebP）と動画（MP4・WebM）だけです'
  }
  if (size === 0) {
    return '中身のないファイルは付けられません'
  }
  const max = isImage ? 10 : 100
  return size > max * MB ? `${isImage ? '画像' : '動画'}は${max}MB までです` : null
}

/** 送るのに失敗した理由 */
export function uploadErrorMessage(error: unknown): string {
  const isWrongType =
    error instanceof ApiError && error.fieldErrors.some((e) => e.code === 'UNSUPPORTED_TYPE')
  return isWrongType ? '中身が、名前の形式と違います' : '送れませんでした'
}

/** 貼り付けたファイル。文字もあれば、文字の貼り付けとして扱う（表計算などは、文字と一緒に絵も入れるため） */
export function pastedFiles(data: {
  files: ArrayLike<File>
  getData: (type: string) => string
}): File[] {
  return data.getData('text/plain') === '' ? Array.from(data.files) : []
}

/** 中身を読む URL。開くたびにサーバーが権限を確かめ、S3 へ転送する。retry は、期限の切れた転送先を使い回さないため */
export function attachmentUrl(id: number, retry = 0): string {
  return `/api/attachments/${id}/file${retry === 0 ? '' : `?retry=${retry}`}`
}

/** 一覧での大きさ（px）。幅 360・高さ 300 に収め、小さい画像は広げない。大きさが分からなければ、決まった枠にする */
export function frameSize({ width, height }: Pick<Attachment, 'width' | 'height'>) {
  if (width === null || height === null) {
    return { width: 240, height: 180 }
  }
  const scale = Math.min(1, 360 / width, 300 / height)
  return { width: Math.round(width * scale), height: Math.round(height * scale) }
}
