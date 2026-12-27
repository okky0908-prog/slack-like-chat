import type { KeyboardEvent } from 'react'

/**
 * 日本語の変換のためのキーか（AC-F30-3）。Safari は、変換が終わった知らせのあとに Enter を送ってくるので、
 * isComposing では見分けられない。そのときの keyCode は 229 になる
 */
export function isConverting(event: KeyboardEvent) {
  return event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229
}
