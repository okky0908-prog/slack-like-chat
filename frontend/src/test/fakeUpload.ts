import { vi } from 'vitest'

/** テスト用の偽の XMLHttpRequest。S3 へ送る所（src/lib/api/upload.ts）だけが使う。進み具合と結果は、テストが決める */
export class FakeUpload {
  static all: FakeUpload[] = []

  method = ''
  url = ''
  headers: Record<string, string> = {}
  body: unknown
  status = 0
  aborted = false
  upload: { onprogress: ((event: ProgressEvent) => void) | null } = { onprogress: null }
  onload: (() => void) | null = null
  onerror: (() => void) | null = null
  onabort: (() => void) | null = null

  open(method: string, url: string) {
    this.method = method
    this.url = url
  }

  setRequestHeader(name: string, value: string) {
    this.headers[name] = value
  }

  send(body: unknown) {
    this.body = body
    FakeUpload.all.push(this)
  }

  abort() {
    this.aborted = true
    this.onabort?.()
  }

  progress(loaded: number, total: number) {
    this.upload.onprogress?.({ lengthComputable: true, loaded, total } as ProgressEvent)
  }

  finish(status = 200) {
    this.status = status
    this.onload?.()
  }

  fail() {
    this.onerror?.()
  }
}

export function fakeUploads() {
  FakeUpload.all = []
  vi.stubGlobal('XMLHttpRequest', FakeUpload)
  return FakeUpload.all
}
