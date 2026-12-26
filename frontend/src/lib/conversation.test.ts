import { describe, expect, test, vi } from 'vitest'
import type { Post, PostPage } from './api/client'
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
  )
  const seqs = () => conversation.getState().window?.posts.map((p) => p.seq)
  return { conversation, requests, seqs }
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

    await c.requests[1].resolve(page([49, 50]))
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
    await c.requests[2].resolve(page([50]))
    expect(c.seqs()).toEqual([50, 51])
  })

  test('まだ開いていなければ_取らない', () => {
    const c = setup()
    c.conversation.loadBefore()
    expect(c.requests).toHaveLength(0)
  })
})

describe('取りこぼし', () => {
  test('番号が飛んで届いたら_出したうえで最新を取り直し_抜けを埋める', async () => {
    const c = await opened([1, 2])

    c.conversation.receive(change(5))
    expect(c.seqs()).toEqual([1, 2, 5])
    expect(c.requests).toHaveLength(2)

    await c.requests[1].resolve(page([1, 2, 3, 4, 5]))
    expect(c.seqs()).toEqual([1, 2, 3, 4, 5])
  })

  test('つなぎ直したら最新を取り_切れている間の投稿を足す', async () => {
    const c = await opened([1, 2])

    c.conversation.catchUp()
    await c.requests[1].resolve(page([1, 2, 3]))

    expect(c.seqs()).toEqual([1, 2, 3])
  })

  test('取っている途中でつなぎ直したら_終わってからもう一度取る', async () => {
    const c = await opened([1])
    c.conversation.catchUp()
    c.conversation.catchUp()
    expect(c.requests).toHaveLength(2)

    await c.requests[1].resolve(page([1]))
    expect(c.requests).toHaveLength(3)
    await c.requests[2].resolve(page([1, 2]))

    expect(c.seqs()).toEqual([1, 2])
    expect(c.requests).toHaveLength(3)
  })

  test('初めの取得の途中でつながったら_終わってからもう一度取る', async () => {
    const c = setup()
    c.conversation.load()
    c.conversation.catchUp()
    expect(c.requests).toHaveLength(1)

    await c.requests[0].resolve(page([1]))
    expect(c.requests).toHaveLength(2)
  })

  test('取り直しに失敗しても出ている投稿は残り_次に届いたときに取り直す', async () => {
    const c = await opened([1, 2])
    c.conversation.receive(change(5))
    await c.requests[1].reject(new Error('x'))
    expect(c.seqs()).toEqual([1, 2, 5])
    expect(c.requests).toHaveLength(2)

    c.conversation.receive(change(6))
    expect(c.requests).toHaveLength(3)
  })

  test('続きを取っている間に_最新に入れ替わったら_続きは捨て_また取れる', async () => {
    const c = await opened([4, 5], { hasBefore: true })
    c.conversation.loadBefore()
    c.conversation.catchUp()
    await c.requests[2].resolve(page([80, 81], { hasBefore: true }))
    await c.requests[1].resolve(page([1, 2, 3]))

    expect(c.seqs()).toEqual([80, 81])
    await vi.waitFor(() => expect(c.conversation.getState().loadingBefore).toBe(false))
    c.conversation.loadBefore()
    expect(c.requests.at(-1)?.before).toBe(80)
  })
})
