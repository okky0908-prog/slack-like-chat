import type { Page } from '@playwright/test'

/** ブラウザで絵を描いて、本物の画像と動画を作る */
export async function draw(page: Page, type: 'image/png' | 'video/webm') {
  const base64 = await page.evaluate(async (mime) => {
    const canvas = document.createElement('canvas')
    canvas.width = 640
    canvas.height = 480
    const context = canvas.getContext('2d')!
    const paint = (n: number) => {
      context.fillStyle = `hsl(${n * 40} 80% 50%)`
      context.fillRect(0, 0, 640, 480)
    }
    paint(1)
    let blob: Blob
    if (mime === 'image/png') {
      blob = await new Promise((resolve) => canvas.toBlob((b) => resolve(b!), mime))
    } else {
      const recorder = new MediaRecorder(canvas.captureStream(20), { mimeType: mime })
      const chunks: Blob[] = []
      recorder.ondataavailable = (event) => chunks.push(event.data)
      const stopped = new Promise((resolve) => (recorder.onstop = resolve))
      recorder.start()
      for (let n = 0; n < 10; n++) {
        paint(n)
        await new Promise((resolve) => requestAnimationFrame(resolve))
      }
      recorder.stop()
      await stopped
      blob = new Blob(chunks, { type: mime })
    }
    const bytes = new Uint8Array(await blob.arrayBuffer())
    return btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join(''))
  }, type)
  return Buffer.from(base64, 'base64')
}
