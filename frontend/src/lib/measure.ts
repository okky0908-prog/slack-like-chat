/** 動画の大きさを待つ時間（ms）。読めない動画でも、送るのを止めない */
const VIDEO_TIMEOUT = 3000

function videoSize(url: string) {
  return new Promise<{ width: number; height: number }>((resolve, reject) => {
    const video = document.createElement('video')
    const timer = setTimeout(reject, VIDEO_TIMEOUT)
    video.preload = 'metadata'
    video.onloadedmetadata = () => {
      clearTimeout(timer)
      resolve({ width: video.videoWidth, height: video.videoHeight })
    }
    video.onerror = () => {
      clearTimeout(timer)
      reject()
    }
    video.src = url
  })
}

async function imageSize(file: File) {
  const bitmap = await createImageBitmap(file)
  const { width, height } = bitmap
  bitmap.close()
  return { width, height }
}

/** 画像・動画の幅と高さ。読み込む前に場所を取るために使う。分からなければ null */
export async function measure(file: File) {
  const url = URL.createObjectURL(file)
  try {
    return await (file.type.startsWith('image/') ? imageSize(file) : videoSize(url))
  } catch {
    return null
  } finally {
    URL.revokeObjectURL(url)
  }
}
