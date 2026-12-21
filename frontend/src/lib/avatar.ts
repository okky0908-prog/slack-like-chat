/*
 * アバター（F-03）。画像があれば画像を、なければ表示名の1文字目を出す
 */

/** 送れる大きさの上限。サーバーの決まり（AvatarRules.MAX_BYTES）と同じ 5MB */
export const AVATAR_MAX_BYTES = 5 * 1024 * 1024

const segmenter = new Intl.Segmenter('ja', { granularity: 'grapheme' })

/** 表示名の1文字目。つなげた絵文字・肌の色つきの絵文字も、見た目の1文字として切り出す */
export function avatarInitial(displayName: string): string {
  const first = segmenter.segment(displayName.trimStart())[Symbol.iterator]().next()
  return first.done ? '' : first.value.segment
}

/**
 * 送る前に確かめられる違反の理由（サーバーの項目 file の理由と同じ code）。なければ null。
 * 大きすぎるファイルは、送ると振り分け役に断られて理由が分からないため、送る前に止める。
 * 形式は、名前や種類では分からない（拡張子だけを変えたファイル。AC-F03-4）ので、中身を見るサーバーに任せる
 */
export function avatarFileError(file: File): string | null {
  return file.size > AVATAR_MAX_BYTES ? 'TOO_LARGE' : null
}
