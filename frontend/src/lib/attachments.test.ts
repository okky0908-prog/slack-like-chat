import { describe, expect, test } from 'vitest'
import { fileError, pastedFiles } from './attachments'

// 添付の決まり（docs/features.md F-35）

const MB = 1024 * 1024

describe('AC-F35-2 選んだファイルの確かめ', () => {
  test.each([
    { type: 'image/jpeg', size: 10 * MB, error: null },
    { type: 'image/png', size: 10 * MB + 1, error: '画像は10MB までです' },
    { type: 'video/mp4', size: 100 * MB, error: null },
    { type: 'video/webm', size: 100 * MB + 1, error: '動画は100MB までです' },
    { type: 'image/gif', size: 0, error: '中身のないファイルは付けられません' },
    {
      type: 'image/svg+xml',
      size: 1,
      error: '付けられるのは、画像（JPEG・PNG・GIF・WebP）と動画（MP4・WebM）だけです',
    },
    {
      type: '',
      size: 1,
      error: '付けられるのは、画像（JPEG・PNG・GIF・WebP）と動画（MP4・WebM）だけです',
    },
  ])('$type $size → $error', ({ type, size, error }) => {
    expect(fileError({ type, size })).toBe(error)
  })
})

test('貼り付けたものに文字もあれば_文字として貼り付ける（表計算などは_絵も一緒に入れるため）', () => {
  const image = new File(['a'], 'image.png', { type: 'image/png' })
  const data = (text: string, files: File[]) => ({ files, getData: () => text })
  expect(pastedFiles(data('', [image]))).toEqual([image])
  expect(pastedFiles(data('A1', [image]))).toEqual([])
  expect(pastedFiles(data('', []))).toEqual([])
})
