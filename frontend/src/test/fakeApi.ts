import { vi } from 'vitest'

/**
 * テスト用の偽のサーバー。`fetch` を置き換え、「方法 道」ごとに決めた応答を返す。
 * 通信の部品（src/lib/api/client.ts）は本物を使うので、CSRF の値やエラーの形の扱いも一緒に確かめられる。
 *
 * - 応答を決めていない道は 404 を返す。ただし、投稿の一覧と差分は空を返す（チャンネルの画面を開くテストで、毎回決めなくて済むように）
 * - 送られたリクエストは `calls` に残る
 */
export interface FakeResponse {
  status: number
  body?: unknown
  headers?: Record<string, string>
}

export interface FakeCall {
  method: string
  path: string
  headers: Headers
  body: unknown
}

type Handler = FakeResponse | ((call: FakeCall) => FakeResponse | Promise<FakeResponse>)

export function problem(status: number, code: string, extra: Record<string, unknown> = {}) {
  return {
    status,
    body: { status, code, requestId: 'test', ...extra },
    headers: { 'Content-Type': 'application/problem+json' },
  }
}

function unhandled(method: string, path: string): FakeResponse {
  const since = /^\/api\/conversations\/\d+\/changes\?since=(\d+)$/.exec(path)
  if (method === 'GET' && since) {
    return {
      status: 200,
      body: { tooMany: false, posts: [], users: {}, lastSeq: Number(since[1]) },
    }
  }
  return method === 'GET' && /^\/api\/conversations\/\d+\/posts$/.test(path)
    ? {
        status: 200,
        body: { posts: [], users: {}, lastSeq: 0, hasBefore: false, hasAfter: false },
      }
    : problem(404, 'NOT_FOUND')
}

export function fakeApi() {
  const handlers = new Map<string, Handler>()
  const calls: FakeCall[] = []

  const fetchMock = vi.fn<typeof fetch>(async (input, init = {}) => {
    const method = (init.method ?? 'GET').toUpperCase()
    const path = String(input)
    // JSON はほどいて残し、フォームの形（ファイルを送るとき）はそのまま残す
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : (init.body ?? undefined)
    const call = { method, path, headers: new Headers(init.headers), body }
    calls.push(call)
    const handler = handlers.get(`${method} ${path}`)
    // 応答を返さない（送っている途中のまま）ようにするときは、終わらない Promise を返す
    const response = await (handler === undefined
      ? unhandled(method, path)
      : typeof handler === 'function'
        ? handler(call)
        : handler)
    const headers = new Headers(response.headers ?? { 'Content-Type': 'application/json' })
    const text = response.body === undefined ? null : JSON.stringify(response.body)
    return new Response(response.status === 204 ? null : text, {
      status: response.status,
      headers,
    })
  })
  vi.stubGlobal('fetch', fetchMock)

  return {
    calls,
    /** 「GET /api/me」のように、方法と道ごとに応答を決める */
    on(route: string, handler: Handler) {
      handlers.set(route, handler)
      return this
    },
  }
}

/** ブラウザの Cookie を消す（テストのあいだで残さない） */
export function clearCookies() {
  for (const cookie of document.cookie.split(';')) {
    const name = cookie.split('=')[0].trim()
    if (name) {
      document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/`
    }
  }
}
