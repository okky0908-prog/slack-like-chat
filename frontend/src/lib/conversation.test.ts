import { describe, expect, test, vi } from 'vitest'
import type { Post, PostChanges, PostPage } from './api/client'
import { createConversation } from './conversation'

// 1つの会話の投稿を、取得と知らせから組み立てる（docs/api.md 5章）。取得は、テストが好きな順に終わらせる

function post(seq: number): Post {
  return {
    id: seq * 10,
    conversationId: 3,
    parentId: null,
    authorId: 7,
    seq,
    changeSeq: seq,
    body: `${seq}番`,
    mentions: [],
    attachments: [],
    reactions: [],
    replyCount: 0,
    lastReplyAt: null,
    createdAt: '2026-12-27T00:00:00Z',
    editedAt: null,
    deletedAt: null,
  }
}

function page(numbers: number[], overrides: Partial<PostPage> = {}): PostPage {
  return {
    posts: numbers.map(post),
    users: {},
    lastSeq: numbers.at(-1) ?? 0,
    hasBefore: false,
    hasAfter: false,
    ...overrides,
  }
}

function changes(numbers: number[], lastSeq = numbers.at(-1) ?? 0): PostChanges {
  return { tooMany: false, posts: numbers.map(post), users: {}, lastSeq }
}

const change = (seq: number) => ({
  conversationId: 3,
  changeSeq: seq,
  post: post(seq),
  users: {},
})

function setup() {
  const requests: {
    before?: number
    resolve: (page: PostPage) => Promise<void>
    reject: (error: unknown) => Promise<void>
  }[] = []
  const differences: {
    since: number
    resolve: (changes: PostChanges) => Promise<void>
    reject: (error: unknown) => Promise<void>
  }[] = []
  const flush = async () => {
    for (let i = 0; i < 5; i++) {
      await Promise.resolve()
    }
  }
  const conversation = createConversation(
    (before) =>
      new Promise((resolve, reject) => {
        requests.push({
          before,
          resolve: (p) => (resolve(p), flush()),
          reject: (e) => (reject(e), flush()),
        })
      }),
    (since) =>
      new Promise((resolve, reject) => {
        differences.push({
          since,
          resolve: (d) => (resolve(d), flush()),
          reject: (e) => (reject(e), flush()),
        })
      }),
  )
  const seqs = () => conversation.getState().window?.posts.map((p) => p.seq)
  return { conversation, requests, differences, seqs }
}

async function opened(numbers: number[], overrides: Partial<PostPage> = {}) {
  const c = setup()
  c.conversation.load()
  await c.requests[0].resolve(page(numbers, overrides))
  return c
}

test('開くと最新を取り_変わるたびに知らせる', async () => {
  const c = setup()
  const listener = vi.fn<() => void>()
  const stop = c.conversation.subscribe(listener)
  c.conversation.load()
  expect(c.requests.map((r) => r.before)).toEqual([undefined])

  await c.requests[0].resolve(page([1, 2]))
  expect(c.seqs()).toEqual([1, 2])
  expect(listener).toHaveBeenCalled()

  stop()
  listener.mockClear()
  c.conversation.receive(change(3))
  expect(listener).not.toHaveBeenCalled()
})

test('取っている間にもう一度呼ばれても_二重に取らない', () => {
  const c = setup()
  c.conversation.load()
  c.conversation.load()
  expect(c.requests).toHaveLength(1)
})

test('取っている間に届いた知らせは_取り終えてから反映する', async () => {
  const c = setup()
  c.conversation.load()
  c.conversation.receive(change(2))
  c.conversation.receive(change(3))

  await c.requests[0].resolve(page([1, 2]))

  expect(c.seqs()).toEqual([1, 2, 3])
  expect(c.requests).toHaveLength(1)
})

test('初めの取得に失敗したら理由を持ち_もう一度取れる', async () => {
  const c = setup()
  c.conversation.load()
  const error = new Error('x')
  await c.requests[0].reject(error)
  expect(c.conversation.getState()).toMatchObject({ window: null, error })

  c.conversation.load()
  expect(c.conversation.getState().error).toBeNull()
  await c.requests[1].resolve(page([1]))
  expect(c.seqs()).toEqual([1])
})

test('初めの取得に失敗したあとにつながったら_取り直す', async () => {
  const c = setup()
  c.conversation.load()
  await c.requests[0].reject(new Error('x'))

  c.conversation.catchUp()
  await c.requests[1].resolve(page([1]))

  expect(c.seqs()).toEqual([1])
})

describe('続き（古い投稿）', () => {
  test('AC-F39-1 一番古い投稿より前を取り_最初まで取ったら_もう取らない', async () => {
    const c = await opened([51, 52], { hasBefore: true })

    c.conversation.loadBefore()
    // 読んでいる間は二重に取らない
    c.conversation.loadBefore()
    expect(c.requests.map((r) => r.before)).toEqual([undefined, 51])
    expect(c.conversation.getState().loadingBefore).toBe(true)

    await c.requests[1].resolve(page([49, 50], { lastSeq: 52 }))
    expect(c.seqs()).toEqual([49, 50, 51, 52])
    await vi.waitFor(() => expect(c.conversation.getState().loadingBefore).toBe(false))
    c.conversation.loadBefore()
    expect(c.requests).toHaveLength(2)
  })

  test('失敗したら理由を持ち_取り直せる', async () => {
    const c = await opened([51], { hasBefore: true })
    const error = new Error('x')
    c.conversation.loadBefore()
    await c.requests[1].reject(error)
    expect(c.conversation.getState()).toMatchObject({ beforeError: error, loadingBefore: false })

    c.conversation.loadBefore()
    expect(c.conversation.getState().beforeError).toBeNull()
    await c.requests[2].resolve(page([50], { lastSeq: 51 }))
    expect(c.seqs()).toEqual([50, 51])
  })

  test('まだ開いていなければ_取らない', () => {
    const c = setup()
    c.conversation.loadBefore()
    expect(c.requests).toHaveLength(0)
  })
})

describe('取りこぼし', () => {
  test('AC-F40-1 番号が飛んで届いたら_出したうえで_反映済みの番号から差分を取り_抜けを埋める', async () => {
    const c = await opened([1, 2])

    c.conversation.receive(change(5))
    expect(c.seqs()).toEqual([1, 2, 5])
    expect(c.differences.map((d) => d.since)).toEqual([2])

    await c.differences[0].resolve(changes([3, 4, 5]))
    expect(c.seqs()).toEqual([1, 2, 3, 4, 5])
    expect(c.requests).toHaveLength(1)
  })

  test('AC-F40-1 つなぎ直したら差分を取り_投稿・編集・削除を反映する', async () => {
    const c = await opened([1, 2, 3])

    c.conversation.catchUp()
    await c.differences[0].resolve({
      ...changes([]),
      posts: [
        post(4),
        { ...post(1), changeSeq: 5, body: '編集後' },
        { ...post(2), changeSeq: 6, body: null, deletedAt: '2026-12-27T00:01:00Z' },
      ],
      lastSeq: 6,
    })

    expect(c.conversation.getState().window).toMatchObject({
      posts: [{ body: '編集後' }, { body: '3番' }, { body: '4番' }],
      appliedSeq: 6,
      catchUp: null,
    })
  })

  test('差分が多すぎたら_最新を取り直して入れ替える（古い投稿の変更が抜けたまま残らないように）', async () => {
    const c = await opened([1, 2])
    c.conversation.catchUp()
    await c.differences[0].resolve({ ...changes([]), tooMany: true, lastSeq: 300 })
    // 取り直している間に届いたもの
    c.conversation.receive(change(301))
    expect(c.requests.map((r) => r.before)).toEqual([undefined, undefined])

    await c.requests[1].resolve(page([2, 299, 300], { hasBefore: true }))

    expect(c.seqs()).toEqual([2, 299, 300, 301])
    expect(c.conversation.getState().window).toMatchObject({
      hasBefore: true,
      appliedSeq: 301,
      catchUp: null,
    })
  })

  test('多すぎたあとの取り直しに失敗しても_出ている投稿は残り_また取れる', async () => {
    const c = await opened([1, 2])
    c.conversation.catchUp()
    await c.differences[0].resolve({ ...changes([]), tooMany: true, lastSeq: 300 })
    await c.requests[1].reject(new Error('x'))
    expect(c.seqs()).toEqual([1, 2])

    c.conversation.catchUp()
    expect(c.differences.map((d) => d.since)).toEqual([2, 2])
  })

  test('取っている途中でつなぎ直したら_終わってからもう一度取る', async () => {
    const c = await opened([1])
    c.conversation.catchUp()
    c.conversation.catchUp()
    expect(c.differences).toHaveLength(1)

    await c.differences[0].resolve(changes([], 1))
    expect(c.differences).toHaveLength(2)
    await c.differences[1].resolve(changes([2]))

    expect(c.seqs()).toEqual([1, 2])
    expect(c.differences).toHaveLength(2)
  })

  test('初めの取得の途中でつながったら_終わってから差分を取る', async () => {
    const c = setup()
    c.conversation.load()
    c.conversation.catchUp()
    expect(c.differences).toHaveLength(0)

    await c.requests[0].resolve(page([1]))
    expect(c.differences.map((d) => d.since)).toEqual([1])
  })

  test('差分を取れなくても_出ている投稿は残り_次に届いたときに取り直す', async () => {
    const c = await opened([1, 2])
    c.conversation.receive(change(5))
    await c.differences[0].reject(new Error('x'))
    expect(c.seqs()).toEqual([1, 2, 5])
    expect(c.differences).toHaveLength(1)

    c.conversation.receive(change(6))
    expect(c.differences.map((d) => d.since)).toEqual([2, 2])
  })

  test('続きを取っている間に_最新に入れ替わったら_続きは捨て_また取れる', async () => {
    const c = await opened([4, 5], { hasBefore: true })
    c.conversation.loadBefore()
    c.conversation.catchUp()
    await c.differences[0].resolve({ ...changes([]), tooMany: true, lastSeq: 300 })
    await c.requests[2].resolve(page([80, 81], { hasBefore: true }))
    await c.requests[1].resolve(page([1, 2, 3], { lastSeq: 81 }))

    expect(c.seqs()).toEqual([80, 81])
    await vi.waitFor(() => expect(c.conversation.getState().loadingBefore).toBe(false))
    c.conversation.loadBefore()
    expect(c.requests.at(-1)?.before).toBe(80)
  })

  test('古い一覧が返り続けたら_3回であきらめて_理由を持つ（取り直しが止まらなくならないように）', async () => {
    const c = await opened([4, 5], { hasBefore: true })
    c.conversation.loadBefore()
    for (let i = 1; i <= 3; i++) {
      expect(c.requests).toHaveLength(1 + i)
      await c.requests[i].resolve(page([1, 2, 3], { lastSeq: 4 }))
    }

    expect(c.requests).toHaveLength(4)
    expect(c.seqs()).toEqual([4, 5])
    expect(c.conversation.getState()).toMatchObject({ loadingBefore: false })
    expect(c.conversation.getState().beforeError).not.toBeNull()
  })

  test('続きを取っている間に反映した変更が_続きに入っていなければ_取り直す', async () => {
    const c = await opened([4, 5], { hasBefore: true })
    c.conversation.loadBefore()
    // 1番の編集。まだ出していない投稿なので、画面には何も起きない
    const edited = { ...post(1), changeSeq: 6, body: '編集後' }
    c.conversation.receive({ ...change(6), post: edited })

    // サーバーが編集の前に読んだ一覧
    await c.requests[1].resolve(page([1, 2, 3], { lastSeq: 5 }))
    expect(c.seqs()).toEqual([4, 5])
    expect(c.requests.map((r) => r.before)).toEqual([undefined, 4, 4])
    await c.requests[2].resolve({
      ...page([], { lastSeq: 6 }),
      posts: [edited, post(2), post(3)],
    })

    expect(c.conversation.getState().window?.posts.map((p) => p.body)).toEqual([
      '編集後',
      '2番',
      '3番',
      '4番',
      '5番',
    ])
  })
})
