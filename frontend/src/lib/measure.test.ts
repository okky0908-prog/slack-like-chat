import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { frameSize } from './attachments'
import { measure } from './measure'

// 画像・動画の大きさ（docs/api.md 2.5）

const revoked = vi.fn<(url: string) => void>()

beforeEach(() => {
  revoked.mockClear()
  vi.stubGlobal('URL', { createObjectURL: () => 'blob:x', revokeObjectURL: revoked })
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

/** 作られた video の要素を受け取る */
function catchVideo() {
  const video = document.createElement('video')
  vi.spyOn(document, 'createElement').mockReturnValue(video)
  return video
}

test('画像は_読み込んで測る。読めなければ null', async () => {
  const file = new File(['a'], 'a.png', { type: 'image/png' })
  vi.stubGlobal('createImageBitmap', async () => ({ width: 80, height: 60, close() {} }))
  expect(await measure(file)).toEqual({ width: 80, height: 60 })

  vi.stubGlobal('createImageBitmap', () => Promise.reject(new Error('壊れた画像')))
  expect(await measure(file)).toBeNull()
  expect(revoked).toHaveBeenCalledTimes(2)
})

test('動画は_情報を読んで測る。読めない・返事がないなら_null にして送るのを止めない', async () => {
  const file = new File(['a'], 'a.mp4', { type: 'video/mp4' })
  const video = catchVideo()
  Object.defineProperties(video, { videoWidth: { value: 640 }, videoHeight: { value: 360 } })
  const read = measure(file)
  video.onloadedmetadata!(new Event('loadedmetadata'))
  expect(await read).toEqual({ width: 640, height: 360 })

  const broken = measure(file)
  video.onerror!(new Event('error'))
  expect(await broken).toBeNull()

  vi.useFakeTimers()
  const silent = measure(file)
  vi.advanceTimersByTime(3000)
  expect(await silent).toBeNull()
})

test.each([
  { width: 3600, height: 1800, expected: { width: 360, height: 180 } },
  { width: 1000, height: 3000, expected: { width: 100, height: 300 } },
  { width: 80, height: 60, expected: { width: 80, height: 60 } },
  { width: null, height: null, expected: { width: 240, height: 180 } },
])('一覧での大きさ：$width × $height', ({ width, height, expected }) => {
  expect(frameSize({ width, height })).toEqual(expected)
})
