import { afterEach, expect, test, vi } from 'vitest'
import { fakeUploads } from '../../test/fakeUpload'
import { putFile } from './upload'

afterEach(() => vi.unstubAllGlobals())

const file = new File(['abc'], 'a.png', { type: 'image/png' })

test('S3 が断る・途中で切れる・取り消すと_失敗になる', async () => {
  const uploads = fakeUploads()
  const put = (signal = new AbortController().signal) =>
    putFile('http://s3.example/a', file, () => {}, signal)

  const refused = put()
  uploads[0].finish(403)
  await expect(refused).rejects.toThrow('S3 に送れませんでした')

  const cut = put()
  uploads[1].fail()
  await expect(cut).rejects.toThrow('S3 に送れませんでした')

  const controller = new AbortController()
  const cancelled = put(controller.signal)
  controller.abort()
  await expect(cancelled).rejects.toThrow('S3 に送れませんでした')
  expect(uploads[2].aborted).toBe(true)
})

test('全体の大きさが分からない間は_進み具合を伝えない', async () => {
  const uploads = fakeUploads()
  const onProgress = vi.fn<(ratio: number) => void>()
  const sending = putFile('http://s3.example/a', file, onProgress, new AbortController().signal)

  uploads[0].upload.onprogress!({ lengthComputable: false, loaded: 1, total: 0 } as ProgressEvent)
  expect(onProgress).not.toHaveBeenCalled()
  uploads[0].progress(3, 3)
  expect(onProgress).toHaveBeenCalledWith(1)
  uploads[0].finish()
  await sending
})
