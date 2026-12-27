import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import type { Attachment, Post } from '../lib/api/client'
import { clearCookies, fakeApi, problem } from '../test/fakeApi'
import { fakeUploads } from '../test/fakeUpload'
import { lastStomp } from '../test/fakeStomp'
import { renderApp } from '../test/renderApp'

// 画像・動画の添付（docs/screens.md 3.2・3.3・D-06、docs/features.md F-35）

vi.mock('../lib/measure', () => ({ measure: async () => ({ width: 80, height: 60 }) }))

const USERS = {
  '1': { displayName: 'アリス', avatarUrl: null, deleted: false },
  '2': { displayName: 'ボブ', avatarUrl: null, deleted: false },
}

const image = (id: number, overrides: Partial<Attachment> = {}): Attachment => ({
  id,
  kind: 'image',
  fileName: `${id}.png`,
  byteSize: 3,
  width: 80,
  height: 60,
  ...overrides,
})

function post(seq: number, overrides: Partial<Post> = {}): Post {
  return {
    id: seq * 10,
    conversationId: 70,
    parentId: null,
    authorId: 1,
    seq,
    changeSeq: seq,
    body: '',
    mentions: [],
    attachments: [],
    reactions: [],
    replyCount: 0,
    lastReplyAt: null,
    createdAt: '2026-12-27T01:02:00Z',
    editedAt: null,
    deletedAt: null,
    ...overrides,
  }
}

function server(posts: Post[]) {
  const channels = [
    {
      conversationId: 70,
      name: 'general',
      description: '',
      isPrivate: false,
      isGeneral: true,
      isMuted: false,
      lastSeq: 0,
      memberCount: 2,
      joined: true,
    },
  ]
  let next = 500
  const api = fakeApi()
    .on('GET /api/me', {
      status: 200,
      body: { id: 1, username: 'alice', displayName: 'アリス', statusText: '', avatarUrl: null },
    })
    .on('GET /api/workspaces', {
      status: 200,
      body: [{ id: 7, name: '開発', role: 'member', generalChannelId: 70 }],
    })
    .on('GET /api/workspaces/7/channels', { status: 200, body: channels })
    .on('GET /api/workspaces/7/sidebar', { status: 200, body: { channels, dms: [], users: {} } })
    .on('GET /api/conversations/70/posts', {
      status: 200,
      body: {
        posts,
        users: USERS,
        lastSeq: posts.at(-1)?.seq ?? 0,
        hasBefore: false,
        hasAfter: false,
      },
    })
    .on('POST /api/conversations/70/attachments', () => {
      next += 1
      return { status: 201, body: { id: next, uploadUrl: `http://s3.example/${next}` } }
    })
  for (let id = 501; id < 510; id++) {
    api
      .on(`POST /api/attachments/${id}/completion`, { status: 200, body: image(id) })
      .on(`DELETE /api/attachments/${id}`, { status: 204 })
  }
  return api
}

async function open(posts: Post[] = []) {
  const api = server(posts)
  const uploads = fakeUploads()
  const app = renderApp('/w/7/c/70')
  await screen.findByRole('log', { name: '投稿' })
  lastStomp().connected()
  const sent = (method: string) => api.calls.filter((c) => c.method === method).map((c) => c.path)
  return { api, uploads, sent, ...app }
}

function file(name: string, type = 'image/png', size?: number) {
  const made = new File(['abc'], name, { type })
  if (size !== undefined) {
    Object.defineProperty(made, 'size', { value: size })
  }
  return made
}

const input = () => screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'メッセージを入力' })
const picker = () => screen.getByLabelText<HTMLInputElement>('ファイルを選ぶ')
const send = () => screen.getByRole('button', { name: '送信' })
const pending = () => screen.getByRole('list', { name: '付けるファイル' })
const names = () =>
  within(pending())
    .getAllByRole('listitem')
    .map((e) => e.getAttribute('aria-label'))

beforeEach(() => {
  clearCookies()
  localStorage.clear()
  document.cookie = 'XSRF-TOKEN=t; path=/'
  vi.stubGlobal(
    'URL',
    Object.assign(URL, { createObjectURL: () => 'blob:x', revokeObjectURL() {} }),
  )
})
afterEach(() => vi.unstubAllGlobals())

describe('送る', () => {
  test('AC-F35-1 進み具合を出し_送り終えるまで投稿できず_本文なしで_付けた順に投稿できる', async () => {
    const { api, uploads, sent, user, unmount } = await open()

    await user.upload(picker(), [file('a.png'), file('b.png')])
    await waitFor(() => expect(uploads).toHaveLength(2))
    expect(names()).toEqual(['a.png', 'b.png'])
    expect(uploads[0]).toMatchObject({
      method: 'PUT',
      url: 'http://s3.example/501',
      headers: { 'Content-Type': 'image/png' },
    })
    expect(api.calls.find((c) => c.path.endsWith('/attachments'))?.body).toEqual({
      fileName: 'a.png',
      contentType: 'image/png',
      byteSize: 3,
      width: 80,
      height: 60,
    })
    act(() => uploads[0].progress(1, 2))
    expect(screen.getByRole('progressbar', { name: 'a.png の進み具合' })).toHaveAttribute(
      'value',
      '0.5',
    )
    await user.type(input(), 'x{Enter}')
    expect(input()).toHaveValue('x')
    await user.clear(input())

    // 後のものが先に終わっても、付けた順のまま
    act(() => uploads[1].finish())
    act(() => uploads[0].finish())
    await waitFor(() => expect(send()).toBeEnabled())
    api.on('POST /api/conversations/70/posts', {
      status: 201,
      body: {
        post: post(1, { attachments: [image(501), image(502)] }),
        root: null,
        users: USERS,
      },
    })
    await user.click(send())

    expect(await screen.findByRole('img', { name: '501.png' })).toBeInTheDocument()
    expect(api.calls.find((c) => c.path.endsWith('/posts') && c.method === 'POST')?.body).toEqual(
      expect.objectContaining({ body: '', attachmentIds: [501, 502] }),
    )
    expect(screen.queryByRole('list', { name: '付けるファイル' })).not.toBeInTheDocument()
    // 投稿したものは、画面を離れても消さない
    unmount()
    // 消すときは、少しあとに通信が始まる
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(sent('DELETE')).toEqual([])
  })

  test('AC-F35-5 1件が失敗しても_ほかの添付と本文は残り_失敗したものだけ送り直せる', async () => {
    const { uploads, sent, user } = await open()
    await user.type(input(), '資料です')
    await user.upload(picker(), [file('a.png'), file('b.png')])
    await waitFor(() => expect(uploads).toHaveLength(2))
    act(() => uploads[0].finish())
    act(() => uploads[1].fail())

    const failed = await screen.findByText('送れませんでした')
    expect(failed).toBeInTheDocument()
    expect(input()).toHaveValue('資料です')
    expect(names()).toEqual(['a.png', 'b.png'])
    expect(send()).toBeDisabled()

    await user.click(screen.getByRole('button', { name: 'b.png を送り直す' }))
    await waitFor(() => expect(uploads).toHaveLength(3))
    expect(uploads[2].url).toBe('http://s3.example/503')
    // 失敗したほうの行は、サーバーからも消す
    expect(sent('DELETE')).toEqual(['/api/attachments/502'])
    act(() => uploads[2].finish())
    await waitFor(() => expect(send()).toBeEnabled())
  })

  test('AC-F35-3 中身が違うと断られたら_理由を出す', async () => {
    const { api, uploads, user } = await open()
    api.on(
      'POST /api/attachments/501/completion',
      problem(400, 'VALIDATION_ERROR', {
        errors: [{ field: 'file', code: 'UNSUPPORTED_TYPE' }],
      }),
    )
    await user.upload(picker(), file('a.png'))
    await waitFor(() => expect(uploads).toHaveLength(1))
    act(() => uploads[0].finish())

    expect(await screen.findByText(/中身が、名前の形式と違います/)).toBeInTheDocument()
  })

  test('AC-F35-2 5件目と_使えないファイルは_理由を出して付けない', async () => {
    const { uploads } = await open()
    const choose = (files: File[]) => fireEvent.change(picker(), { target: { files } })

    choose([file('a.svg', 'image/svg+xml'), file('b.png', 'image/png', 10 * 1024 * 1024 + 1)])
    expect(screen.getByRole('alert')).toHaveTextContent('a.svg：付けられるのは')
    expect(screen.getByRole('alert')).toHaveTextContent('b.png：画像は10MB までです')
    expect(uploads).toHaveLength(0)

    choose(['1', '2', '3', '4', '5'].map((n) => file(`${n}.png`)))
    expect(names()).toEqual(['1.png', '2.png', '3.png', '4.png'])
    expect(screen.getByRole('alert')).toHaveTextContent('付けられるのは4件までです')
    await waitFor(() => expect(uploads).toHaveLength(4))

    // 正しいものを選び直すと、理由は消える
    choose([])
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  test('送っている間に取り消せ_ほかの場所へ移ると_使わないものを消す', async () => {
    const { uploads, sent, user, unmount } = await open()
    await user.upload(picker(), [file('a.png'), file('b.png')])
    await waitFor(() => expect(uploads).toHaveLength(2))

    await user.click(screen.getByRole('button', { name: 'a.png を取り消す' }))
    expect(uploads[0].aborted).toBe(true)
    expect(names()).toEqual(['b.png'])
    expect(sent('DELETE')).toEqual(['/api/attachments/501'])
    expect(input()).toHaveFocus()

    unmount()
    expect(uploads[1].aborted).toBe(true)
    await waitFor(() =>
      expect(sent('DELETE')).toEqual(['/api/attachments/501', '/api/attachments/502']),
    )
  })

  test('ファイルを置く・画像を貼り付けることでも付けられ_文字の貼り付けは変えない', async () => {
    const { uploads } = await open()
    fireEvent.paste(input(), {
      clipboardData: { files: [file('image.png')], getData: () => '' },
    })
    fireEvent.paste(input(), {
      clipboardData: { files: [file('表.png')], getData: () => 'A1' },
    })
    fireEvent.drop(screen.getByRole('log', { name: '投稿' }), {
      dataTransfer: { files: [file('c.mp4', 'video/mp4')], types: ['Files'] },
    })

    await waitFor(() => expect(uploads).toHaveLength(2))
    expect(names()).toEqual(['image.png', 'c.mp4'])
  })

  test('書けない場所にファイルを置いても_付けず_画面も移らない', async () => {
    const root = post(1, { body: null, deletedAt: '2026-12-27T01:03:00Z', replyCount: 1 })
    const { api, uploads, user } = await open([root])
    api.on('GET /api/posts/10/replies', {
      status: 200,
      body: { root, posts: [], users: USERS, lastSeq: 1, hasBefore: false, hasAfter: false },
    })
    await user.click(screen.getByRole('button', { name: '返信 1件' }))
    await screen.findByText('元の投稿が削除されたため、返信できません')

    const isAllowed = fireEvent.drop(screen.getByRole('log', { name: '返信' }), {
      dataTransfer: { files: [file('a.png')], types: ['Files'] },
    })

    expect(isAllowed).toBe(false)
    await act(async () => {})
    expect(api.calls.filter((c) => c.method === 'POST')).toEqual([])
    expect(uploads).toHaveLength(0)
  })

  test('添付の違う自分の投稿が先に届いても_送信中のものを隠さない', async () => {
    const { api, uploads, user } = await open()
    await user.upload(picker(), file('a.png'))
    await waitFor(() => expect(uploads).toHaveLength(1))
    act(() => uploads[0].finish())
    await waitFor(() => expect(send()).toBeEnabled())
    api.on('POST /api/conversations/70/posts', () => new Promise(() => {}))
    await user.click(send())
    await screen.findByText('送信中…')

    // 別のブラウザから送った、同じ本文（空）の投稿
    const other = post(1, { attachments: [image(9)] })
    act(() =>
      lastStomp().message('post.changed', {
        conversationId: 70,
        changeSeq: 1,
        post: other,
        users: USERS,
      }),
    )

    expect(await screen.findByRole('img', { name: '9.png' })).toBeInTheDocument()
    expect(screen.getByText('送信中…')).toBeInTheDocument()
  })

  test('投稿に失敗したら_添付と一緒に残り_送り直せる', async () => {
    const { api, uploads, user } = await open()
    await user.upload(picker(), file('a.png'))
    await waitFor(() => expect(uploads).toHaveLength(1))
    act(() => uploads[0].finish())
    await waitFor(() => expect(send()).toBeEnabled())
    api.on('POST /api/conversations/70/posts', problem(503, 'UNAVAILABLE'))
    await user.click(send())

    await screen.findByText('送信できませんでした')
    expect(screen.getByRole('img', { name: '501.png' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '送り直す' }))

    await waitFor(() => {
      const posts = api.calls.filter((c) => c.method === 'POST' && c.path.endsWith('/posts'))
      expect(posts).toHaveLength(2)
      expect(posts[1].body).toEqual(posts[0].body)
    })
  })
})

describe('見る', () => {
  test('AC-F35-1 画像は押すと大きく見られ_動画は自動では再生しない', async () => {
    const { user } = await open([
      post(1, { attachments: [image(5), image(6, { kind: 'video', fileName: '動き.mp4' })] }),
    ])

    const small = screen.getByRole('img', { name: '5.png' })
    expect(small).toHaveAttribute('src', '/api/attachments/5/file')
    // 読み込む前に場所を取る
    expect(small).toHaveAttribute('width', '80')
    const video = screen.getByLabelText('動き.mp4')
    expect(video.tagName).toBe('VIDEO')
    expect(video).toHaveAttribute('controls')
    expect(video).not.toHaveAttribute('autoplay')
    expect(video).toHaveAttribute('preload', 'metadata')
    // 本文のない投稿に、空の枠を出さない
    expect(screen.queryByTestId('post-body')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '5.png を大きく見る' }))
    const dialog = screen.getByRole('dialog', { name: '5.png' })
    expect(within(dialog).getByRole('img', { name: '5.png' })).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: '閉じる' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  test('読み込めなかったら_もう一度読める', async () => {
    const { user } = await open([post(1, { attachments: [image(5)] })])
    fireEvent.error(screen.getByRole('img', { name: '5.png' }))

    expect(screen.getByText(/5.png を読み込めませんでした/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'もう一度試す' }))

    // 期限の切れた転送先を使い回さないように、別の URL で読む
    expect(screen.getByRole('img', { name: '5.png' })).toHaveAttribute(
      'src',
      '/api/attachments/5/file?retry=1',
    )
  })

  test('AC-F32-1 添付があれば_編集で本文を空にできる', async () => {
    const { api, user } = await open([post(1, { body: 'a', attachments: [image(5)] })])
    api.on('PATCH /api/posts/10', {
      status: 200,
      body: {
        post: post(1, { changeSeq: 2, attachments: [image(5)] }),
        root: null,
        users: USERS,
      },
    })
    await user.click(screen.getByRole('button', { name: '編集' }))
    await user.clear(screen.getByRole('textbox', { name: 'メッセージを編集' }))
    await user.click(screen.getByRole('button', { name: '保存' }))

    await waitFor(() => expect(screen.queryByTestId('post-body')).not.toBeInTheDocument())
    expect(screen.getByRole('img', { name: '5.png' })).toBeInTheDocument()
  })

  test('削除を確かめるとき_添付も消えることを示す', async () => {
    const { user } = await open([post(1, { attachments: [image(5), image(6)] })])
    await user.click(screen.getByRole('button', { name: '削除' }))

    expect(screen.getByRole('dialog', { name: '投稿を削除' })).toHaveTextContent('添付 2件')
  })
})
