import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { clearCookies, fakeApi, problem } from '../../test/fakeApi'
import {
  ApiError,
  getWorkspaceInvite,
  login,
  logout,
  removeAvatar,
  request,
  setUnauthorizedHandler,
  updateProfile,
  uploadAvatar,
} from './client'

beforeEach(() => {
  clearCookies()
})

afterEach(() => {
  setUnauthorizedHandler(null)
  vi.unstubAllGlobals()
})

describe('送るとき', () => {
  test('変更する操作では_CookieのCSRFの値をヘッダーに入れ_JSONで送る', async () => {
    document.cookie = 'XSRF-TOKEN=token-1; path=/'
    const api = fakeApi().on('POST /api/auth/login', { status: 200, body: { id: 1 } })

    await login({ username: 'alice', password: 'secret123' })

    const call = api.calls[0]
    expect(call.headers.get('X-XSRF-TOKEN')).toBe('token-1')
    expect(call.headers.get('Content-Type')).toBe('application/json')
    expect(call.body).toEqual({ username: 'alice', password: 'secret123' })
  })

  test('CSRFの値をまだ持っていなければ_先に受け取ってから送る', async () => {
    const api = fakeApi()
      .on('GET /api/health', () => {
        document.cookie = 'XSRF-TOKEN=token-2; path=/'
        return { status: 200, body: { version: 'dev' } }
      })
      .on('POST /api/auth/logout', { status: 204 })

    await logout()

    expect(api.calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      'GET /api/health',
      'POST /api/auth/logout',
    ])
    expect(api.calls[1].headers.get('X-XSRF-TOKEN')).toBe('token-2')
  })

  test('読むだけの操作には_CSRFの値を入れない', async () => {
    const api = fakeApi().on('GET /api/me', { status: 200, body: { id: 1 } })

    await request('/api/me')

    expect(api.calls).toHaveLength(1)
    expect(api.calls[0].headers.get('X-XSRF-TOKEN')).toBeNull()
  })

  test('ファイルは_CSRFの値を入れ_Content-Typeを決めずにフォームの形で送る', async () => {
    document.cookie = 'XSRF-TOKEN=token-3; path=/'
    const api = fakeApi().on('PUT /api/me/avatar', { status: 200, body: { id: 1 } })
    const file = new File(['x'], 'a.png', { type: 'image/png' })

    await uploadAvatar(file)

    const call = api.calls[0]
    expect(call.headers.get('X-XSRF-TOKEN')).toBe('token-3')
    // 区切りの文字列つきの multipart/form-data は、ブラウザが付ける
    expect(call.headers.get('Content-Type')).toBeNull()
    expect((call.body as FormData).get('file')).toBe(file)
  })

  test('プロフィールの変更とアバターを外す操作は_それぞれの道に送る', async () => {
    document.cookie = 'XSRF-TOKEN=t; path=/'
    const api = fakeApi()
      .on('PATCH /api/me', { status: 200, body: { id: 1 } })
      .on('DELETE /api/me/avatar', { status: 200, body: { id: 1 } })

    await updateProfile({ displayName: 'ボブ' })
    await removeAvatar()

    expect(api.calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      'PATCH /api/me',
      'DELETE /api/me/avatar',
    ])
    expect(api.calls[0].body).toEqual({ displayName: 'ボブ' })
  })

  test('204は中身なしで返す', async () => {
    document.cookie = 'XSRF-TOKEN=t; path=/'
    fakeApi().on('POST /api/auth/logout', { status: 204 })

    await expect(logout()).resolves.toBeUndefined()
  })
})

describe('招待リンクを見るとき', () => {
  test('AC-F11-1 リンクがあれば_トークンと期限を返し_なければ（204）null を返す', async () => {
    let issued = true
    fakeApi().on('GET /api/workspaces/7/invite', () =>
      issued
        ? { status: 200, body: { token: 'abc', expiresAt: '2026-12-31T01:00:00Z' } }
        : { status: 204 },
    )

    await expect(getWorkspaceInvite(7)).resolves.toEqual({
      token: 'abc',
      expiresAt: '2026-12-31T01:00:00Z',
    })
    issued = false
    await expect(getWorkspaceInvite(7)).resolves.toBeNull()
  })
})

describe('失敗したとき', () => {
  test('エラーの形を読み_codeと項目ごとの理由と残りの秒数を持つ', async () => {
    document.cookie = 'XSRF-TOKEN=t; path=/'
    fakeApi().on('POST /api/auth/login', {
      ...problem(429, 'LOGIN_LOCKED', { errors: [{ field: 'username', code: 'TOO_SHORT' }] }),
      headers: { 'Content-Type': 'application/problem+json', 'Retry-After': '120' },
    })

    const error = await login({ username: 'a', password: 'b' }).catch((e: unknown) => e)

    expect(error).toBeInstanceOf(ApiError)
    expect(error).toMatchObject({
      status: 429,
      code: 'LOGIN_LOCKED',
      fieldErrors: [{ field: 'username', code: 'TOO_SHORT' }],
      retryAfterSeconds: 120,
    })
  })

  test.each(['soon', '', '0'])(
    'Retry-Afterが正の秒数でなければ_残りの秒数は持たない（%j）',
    async (retryAfter) => {
      document.cookie = 'XSRF-TOKEN=t; path=/'
      fakeApi().on('POST /api/auth/login', {
        ...problem(429, 'LOGIN_LOCKED'),
        headers: { 'Content-Type': 'application/problem+json', 'Retry-After': retryAfter },
      })

      await expect(login({ username: 'a', password: 'b' })).rejects.toMatchObject({
        retryAfterSeconds: null,
      })
    },
  )

  test('通信そのものに失敗したら_NETWORK_ERROR', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>().mockRejectedValue(new TypeError('Failed to fetch')),
    )

    await expect(request('/api/me')).rejects.toMatchObject({ status: 0, code: 'NETWORK_ERROR' })
  })

  test('エラーの形でない応答は_UNKNOWN', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn<typeof fetch>()
        .mockResolvedValue(new Response('<html>Bad Gateway</html>', { status: 502 })),
    )

    await expect(request('/api/me')).rejects.toMatchObject({ status: 502, code: 'UNKNOWN' })
  })

  test('ログインが切れていたら_登録した処理を呼ぶ', async () => {
    fakeApi().on('GET /api/me', problem(401, 'UNAUTHENTICATED'))
    const handler = vi.fn<() => void>()
    setUnauthorizedHandler(handler)

    await expect(request('/api/me')).rejects.toMatchObject({ code: 'UNAUTHENTICATED' })
    expect(handler).toHaveBeenCalledOnce()
  })

  test('ログインの失敗の401では_登録した処理を呼ばない', async () => {
    document.cookie = 'XSRF-TOKEN=t; path=/'
    fakeApi().on('POST /api/auth/login', problem(401, 'BAD_CREDENTIALS'))
    const handler = vi.fn<() => void>()
    setUnauthorizedHandler(handler)

    await expect(login({ username: 'alice', password: 'x' })).rejects.toMatchObject({
      code: 'BAD_CREDENTIALS',
    })
    expect(handler).not.toHaveBeenCalled()
  })
})
