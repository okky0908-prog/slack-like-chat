/**
 * 署名付き URL（S3）へファイルを送る（docs/api.md 2.5）。fetch では送った量が分からないので、XMLHttpRequest を使う
 *
 * @param onProgress 送った割合（0〜1）
 */
export function putFile(
  url: string,
  file: File,
  onProgress: (ratio: number) => void,
  signal: AbortSignal,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest()
    const fail = () => reject(new Error('S3 に送れませんでした'))
    request.open('PUT', url)
    // 発行したときの形式と違うと、S3 が断る
    request.setRequestHeader('Content-Type', file.type)
    request.upload.onprogress = (event) => {
      if (event.lengthComputable) {
        onProgress(event.loaded / event.total)
      }
    }
    request.onload = () => (request.status >= 200 && request.status < 300 ? resolve() : fail())
    request.onerror = fail
    request.onabort = fail
    signal.addEventListener('abort', () => request.abort())
    request.send(file)
  })
}
