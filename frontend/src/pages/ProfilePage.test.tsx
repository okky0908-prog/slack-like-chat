import { fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { clearCookies, fakeApi, problem } from '../test/fakeApi'
import { renderApp } from '../test/renderApp'

const ME = {
  id: 1,
  username: 'alice',
  displayName: 'アリス',
  statusText: '休み中',
  avatarUrl: null as string | null,
}
const WITH_AVATAR = { ...ME, avatarUrl: '/api/users/1/avatar?v=a1' }

/** 中身を決めた大きさの画像のファイル（中身の形式はサーバーが確かめるので、ここでは大きさだけが要る） */
function imageFile(bytes: number, name = 'face.png', type = 'image/png') {
  return new File([new Uint8Array(bytes)], name, { type })
}

beforeEach(() => {
  clearCookies()
  document.cookie = 'XSRF-TOKEN=t; path=/'
})

afterEach(() => {
  vi.unstubAllGlobals()
})

async function openProfile(me = ME) {
  const api = fakeApi().on('GET /api/me', { status: 200, body: me })
  const view = renderApp('/settings/profile')
  await screen.findByRole('heading', { level: 1, name: 'プロフィールの設定' })
  return { api, ...view }
}

describe('S-30 プロフィールの設定', () => {
  test('今の表示名とステータスが入っていて_ユーザーIDは見るだけ', async () => {
    await openProfile()

    expect(screen.getByLabelText('表示名')).toHaveValue('アリス')
    expect(screen.getByLabelText('ステータス')).toHaveValue('休み中')
    expect(screen.getByText('@alice（変えられません）')).toBeInTheDocument()
    await waitFor(() => expect(document.title).toBe('プロフィールの設定 | Slack風チャット'))
    expect(screen.getByRole('link', { name: '← 戻る' })).toHaveAttribute('href', '/')
  })

  test('ログインしていなければ_S-01へ移る', async () => {
    fakeApi().on('GET /api/me', problem(401, 'UNAUTHENTICATED'))
    renderApp('/settings/profile')

    expect(await screen.findByRole('heading', { level: 1, name: 'ログイン' })).toBeInTheDocument()
    expect(screen.getByTestId('location')).toHaveTextContent('/login?next=%2Fsettings%2Fprofile')
  })

  test('AC-F03-2 表示名とステータスを保存すると_送った値で自分の情報が変わり_保存したことを知らせる', async () => {
    const { api, user, queryClient } = await openProfile()
    api.on('PATCH /api/me', (call) => ({
      status: 200,
      body: { ...ME, ...(call.body as object) },
    }))

    await user.clear(screen.getByLabelText('表示名'))
    await user.type(screen.getByLabelText('表示名'), 'ありす')
    await user.clear(screen.getByLabelText('ステータス'))
    await user.click(screen.getByRole('button', { name: '保存' }))

    expect(await screen.findByRole('status')).toHaveTextContent('保存しました')
    const patch = api.calls.find((c) => c.method === 'PATCH')
    expect(patch?.body).toEqual({ displayName: 'ありす', statusText: '' })
    expect(patch?.headers.get('X-XSRF-TOKEN')).toBe('t')
    expect(queryClient.getQueryData(['me'])).toMatchObject({
      displayName: 'ありす',
      statusText: '',
    })
  })

  test('保存したあとに入力を書き換えたら_保存しましたの知らせを消す', async () => {
    const { api, user } = await openProfile()
    api.on('PATCH /api/me', (call) => ({
      status: 200,
      body: { ...ME, ...(call.body as object) },
    }))

    await user.click(screen.getByRole('button', { name: '保存' }))
    expect(await screen.findByRole('status')).toHaveTextContent('保存しました')
    await user.type(screen.getByLabelText('ステータス'), '！')

    expect(screen.queryByRole('status')).toBeNull()
  })

  test('AC-F03-2 決まりの外なら_理由を項目の下に出し_入力は消さず_最初の違反の欄にフォーカスを移す', async () => {
    const { api, user } = await openProfile()
    api.on(
      'PATCH /api/me',
      problem(400, 'VALIDATION_ERROR', {
        errors: [
          { field: 'displayName', code: 'TOO_LONG' },
          { field: 'statusText', code: 'TOO_LONG' },
        ],
      }),
    )

    await user.type(screen.getByLabelText('表示名'), 'あ'.repeat(30))
    await user.click(screen.getByRole('button', { name: '保存' }))

    expect(await screen.findByText('表示名は30文字以内にしてください')).toBeInTheDocument()
    expect(screen.getByText('ステータスは100文字以内にしてください')).toBeInTheDocument()
    expect(screen.getByLabelText('表示名')).toHaveValue(`アリス${'あ'.repeat(30)}`)
    expect(screen.getByLabelText('表示名')).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByLabelText('表示名')).toHaveFocus()
    expect(screen.queryByRole('status')).toBeNull()
  })

  test.each([
    ['displayName', 'REQUIRED', '表示名を入れてください'],
    ['displayName', 'INVALID_FORMAT', '表示名に改行や、文字の向きを変える記号は使えません'],
    ['statusText', 'INVALID_FORMAT', 'ステータスに改行や、文字の向きを変える記号は使えません'],
  ])('AC-F03-2 %s の理由 %s の文言を出す', async (field, code, message) => {
    const { api, user } = await openProfile()
    api.on('PATCH /api/me', problem(400, 'VALIDATION_ERROR', { errors: [{ field, code }] }))

    await user.click(screen.getByRole('button', { name: '保存' }))

    expect(await screen.findByText(message)).toBeInTheDocument()
  })

  test('保存の通信に失敗したら_ボタンの上に理由を出す', async () => {
    const { api, user } = await openProfile()
    api.on('PATCH /api/me', problem(503, 'UNAVAILABLE'))

    await user.click(screen.getByRole('button', { name: '保存' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('しばらくしてからやり直してください')
  })

  test('送っている間は_保存のボタンを押せない', async () => {
    const { api, user } = await openProfile()
    api.on('PATCH /api/me', () => new Promise<never>(() => {}))

    await user.click(screen.getByRole('button', { name: '保存' }))

    expect(await screen.findByRole('button', { name: '保存中…' })).toBeDisabled()
  })
})

describe('S-30 アバター', () => {
  test('AC-F03-3 アバターがなければ_表示名の1文字目を出し_外すボタンは出さない', async () => {
    await openProfile()

    expect(screen.getByTestId('avatar')).toHaveTextContent('ア')
    expect(screen.queryByRole('button', { name: 'アバターを外す' })).toBeNull()
  })

  test('アバターがあれば_その画像を出す', async () => {
    await openProfile(WITH_AVATAR)

    expect(screen.getByTestId('avatar').querySelector('img')).toHaveAttribute(
      'src',
      '/api/users/1/avatar?v=a1',
    )
  })

  test('画像が読めなければ_表示名の1文字目に戻す', async () => {
    await openProfile(WITH_AVATAR)

    fireEvent.error(screen.getByTestId('avatar').querySelector('img') as HTMLImageElement)

    expect(screen.getByTestId('avatar')).toHaveTextContent('ア')
  })

  test('AC-F03-2 5MBちょうどの画像を選ぶと_すぐにfileの項目で送り_新しい画像に変わる', async () => {
    const { api, user } = await openProfile()
    api.on('PUT /api/me/avatar', { status: 200, body: WITH_AVATAR })
    const file = imageFile(5 * 1024 * 1024)

    await user.upload(screen.getByLabelText('アバターの画像を選ぶ'), file)

    await waitFor(() =>
      expect(screen.getByTestId('avatar').querySelector('img')).toHaveAttribute(
        'src',
        '/api/users/1/avatar?v=a1',
      ),
    )
    const puts = api.calls.filter((c) => c.method === 'PUT')
    expect(puts).toHaveLength(1)
    expect(puts[0].body).toBeInstanceOf(FormData)
    expect((puts[0].body as FormData).get('file')).toBe(file)
    expect(puts[0].headers.get('X-XSRF-TOKEN')).toBe('t')
    // 区切りの文字列はブラウザが付けるので、自分では Content-Type を決めない
    expect(puts[0].headers.get('Content-Type')).toBeNull()
  })

  test('AC-F03-2 5MBを超える画像は_送らずに理由を出す', async () => {
    const { api, user } = await openProfile()

    await user.upload(screen.getByLabelText('アバターの画像を選ぶ'), imageFile(5 * 1024 * 1024 + 1))

    expect(await screen.findByText('アバターは5MB までにしてください')).toBeInTheDocument()
    expect(api.calls.some((c) => c.method === 'PUT')).toBe(false)
  })

  test('AC-F03-4 中身が画像でないとサーバーが断ったら_理由を出し_アバターは変えない', async () => {
    const { api, user } = await openProfile()
    api.on(
      'PUT /api/me/avatar',
      problem(400, 'VALIDATION_ERROR', { errors: [{ field: 'file', code: 'UNSUPPORTED_TYPE' }] }),
    )

    await user.upload(screen.getByLabelText('アバターの画像を選ぶ'), imageFile(10, 'memo.png'))

    expect(
      await screen.findByText('アバターにできるのは JPEG・PNG・WebP の画像だけです'),
    ).toBeInTheDocument()
    expect(screen.getByTestId('avatar')).toHaveTextContent('ア')
  })

  test('置き場所に置けなかったら_理由を出す', async () => {
    const { api, user } = await openProfile()
    api.on('PUT /api/me/avatar', problem(503, 'UNAVAILABLE'))

    await user.upload(screen.getByLabelText('アバターの画像を選ぶ'), imageFile(10))

    expect(await screen.findByText('しばらくしてからやり直してください')).toBeInTheDocument()
  })

  test('同じファイルを選び直しても_もう一度送る', async () => {
    const { api, user } = await openProfile()
    api.on('PUT /api/me/avatar', problem(503, 'UNAVAILABLE'))
    const file = imageFile(10)

    await user.upload(screen.getByLabelText('アバターの画像を選ぶ'), file)
    await screen.findByText('しばらくしてからやり直してください')
    await user.upload(screen.getByLabelText('アバターの画像を選ぶ'), file)

    await waitFor(() => expect(api.calls.filter((c) => c.method === 'PUT')).toHaveLength(2))
  })

  test('アバターを選ぶボタンで_ファイルを選ぶ画面を開く', async () => {
    const { user } = await openProfile()
    const input = screen.getByLabelText('アバターの画像を選ぶ')
    const click = vi.spyOn(input, 'click')

    await user.click(screen.getByRole('button', { name: 'アバターを選ぶ' }))

    expect(click).toHaveBeenCalledOnce()
  })

  test('AC-F03-3 アバターを外すと_表示名の1文字目に戻る', async () => {
    const { api, user } = await openProfile(WITH_AVATAR)
    api.on('DELETE /api/me/avatar', { status: 200, body: ME })

    await user.click(screen.getByRole('button', { name: 'アバターを外す' }))

    await waitFor(() => expect(screen.getByTestId('avatar')).toHaveTextContent('ア'))
    expect(screen.queryByRole('button', { name: 'アバターを外す' })).toBeNull()
  })

  test('アバターを外せなかったら_理由を出す', async () => {
    const { api, user } = await openProfile(WITH_AVATAR)
    api.on('DELETE /api/me/avatar', problem(503, 'UNAVAILABLE'))

    await user.click(screen.getByRole('button', { name: 'アバターを外す' }))

    expect(await screen.findByText('しばらくしてからやり直してください')).toBeInTheDocument()
  })

  test('アバターを変えても_書きかけの表示名は消えない', async () => {
    const { api, user } = await openProfile(WITH_AVATAR)
    api.on('DELETE /api/me/avatar', { status: 200, body: ME })

    await user.type(screen.getByLabelText('表示名'), 'さん')
    await user.click(screen.getByRole('button', { name: 'アバターを外す' }))

    await waitFor(() => expect(screen.getByTestId('avatar')).toHaveTextContent('ア'))
    expect(screen.getByLabelText('表示名')).toHaveValue('アリスさん')
  })
})

describe('S-10 から', () => {
  test('自分のメニューからプロフィールの設定へ移れる', async () => {
    fakeApi()
      .on('GET /api/me', { status: 200, body: ME })
      .on('GET /api/workspaces', { status: 200, body: [] })
    const { user } = renderApp('/')

    await user.click(await screen.findByRole('button', { name: /自分のメニュー/ }))
    await user.click(screen.getByRole('link', { name: 'プロフィールの設定' }))

    expect(
      await screen.findByRole('heading', { level: 1, name: 'プロフィールの設定' }),
    ).toBeInTheDocument()
  })
})
