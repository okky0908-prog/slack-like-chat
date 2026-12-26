import { describe, expect, test } from 'vitest'
import type { Post, PostPage } from '../api/client'
import {
  addBefore,
  failCatchUp,
  finishCatchUp,
  openWindow,
  refreshLatest,
  receiveChange,
  type PostChanged,
  type PostWindow,
} from './posts'

// 届いた変更の扱い（docs/test-plan.md 5.2、docs/api.md 5.1）

function post(seq: number, overrides: Partial<Post> = {}): Post {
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
    ...overrides,
  }
}

function change(changed: Post, changeSeq = changed.changeSeq): PostChanged {
  return { conversationId: 3, changeSeq, post: changed, users: {} }
}

/** 1〜5番を出していて、5番まで反映した画面 */
function shown(overrides: Partial<PostWindow> = {}): PostWindow {
  return {
    posts: [1, 2, 3, 4, 5].map((seq) => post(seq)),
    users: {},
    appliedSeq: 5,
    hasBefore: false,
    hasAfter: false,
    catchUp: null,
    ...overrides,
  }
}

const seqs = (window: PostWindow) => window.posts.map((p) => p.seq)
const body = (window: PostWindow, seq: number) => window.posts.find((p) => p.seq === seq)?.body

test('反映済み＋1なら_反映して番号を進め_差分は取らない', () => {
  const { window, fetchSince } = receiveChange(shown(), change(post(6)))

  expect(seqs(window)).toEqual([1, 2, 3, 4, 5, 6])
  expect(window.appliedSeq).toBe(6)
  expect(fetchSince).toBeNull()
})

test('番号が飛んでいたら_反映するが番号は進めず_反映済みの番号から差分を取る', () => {
  const { window, fetchSince } = receiveChange(shown(), change(post(8)))

  expect(seqs(window)).toEqual([1, 2, 3, 4, 5, 8])
  expect(window.appliedSeq).toBe(5)
  expect(fetchSince).toBe(5)

  const done = finishCatchUp(window, { posts: [post(6), post(7), post(8)], users: {}, lastSeq: 8 })
  expect(seqs(done.window)).toEqual([1, 2, 3, 4, 5, 6, 7, 8])
  expect(done.window.appliedSeq).toBe(8)
  expect(done.window.catchUp).toBeNull()
  expect(done.fetchSince).toBeNull()
})

test('反映済み以下でも_画面の投稿より新しければ反映し_番号は変えない', () => {
  const window = shown({ appliedSeq: 9 })

  const result = receiveChange(window, change(post(3, { changeSeq: 8, body: '編集後' })))

  expect(body(result.window, 3)).toBe('編集後')
  expect(result.window.appliedSeq).toBe(9)
  expect(result.fetchSince).toBeNull()
})

test.each([8, 7])(
  '反映済み以下で_画面の投稿と同じか古ければ反映しない（届いた changeSeq %i）',
  (changeSeq) => {
    const window = shown({ appliedSeq: 9 })
    window.posts[2] = post(3, { changeSeq: 8, body: '新しい' })

    const result = receiveChange(window, change(post(3, { changeSeq, body: '届いた' })))

    expect(body(result.window, 3)).toBe('新しい')
    expect(result.window.appliedSeq).toBe(9)
  },
)

test('反映済み以下で_画面にない投稿は足さない（もう消えたものが戻らないように）', () => {
  const window = shown({ posts: [post(1), post(2), post(4), post(5)], appliedSeq: 9 })

  expect(seqs(receiveChange(window, change(post(3))).window)).toEqual([1, 2, 4, 5])
})

describe('差分を取っている途中', () => {
  const catching = () => receiveChange(shown(), change(post(8))).window

  test('次の変更が届いても_二重には取らず_取り終えてから続いているところまで進める', () => {
    const during = receiveChange(catching(), change(post(9)))
    expect(during.fetchSince).toBeNull()
    expect(during.window.appliedSeq).toBe(5)

    const done = finishCatchUp(during.window, {
      posts: [post(6), post(7), post(8)],
      users: {},
      lastSeq: 8,
    })
    expect(done.window.appliedSeq).toBe(9)
    expect(done.fetchSince).toBeNull()
  })

  test('途中の変更が前後して届いても_続いているところまで進める', () => {
    const during = [post(10), post(9)].reduce(
      (window, next) => receiveChange(window, change(next)).window,
      catching(),
    )

    const done = finishCatchUp(during, {
      posts: [post(6), post(7), post(8)],
      users: {},
      lastSeq: 8,
    })

    expect(done.window.appliedSeq).toBe(10)
    expect(done.fetchSince).toBeNull()
  })

  test('取り終えても飛んでいれば_進めたところからもう一度取る', () => {
    const during = receiveChange(catching(), change(post(11))).window

    const done = finishCatchUp(during, {
      posts: [post(6), post(7), post(8), post(9)],
      users: {},
      lastSeq: 9,
    })

    expect(done.window.appliedSeq).toBe(9)
    expect(done.fetchSince).toBe(9)
    expect(done.window.catchUp).not.toBeNull()
  })

  test('古い差分が_途中で届いた新しい投稿を上書きしない', () => {
    const edited = change(post(6, { changeSeq: 9, body: '編集後' }))
    const during = receiveChange(catching(), edited).window

    const done = finishCatchUp(during, { posts: [post(6)], users: {}, lastSeq: 8 })

    expect(body(done.window, 6)).toBe('編集後')
  })

  test('途中で消えた投稿を_古い差分が戻さない', () => {
    const gone = { changeSeq: 9, body: null, deletedAt: '2026-12-27T00:01:00Z' }
    const during = [post(6, gone), post(3, { ...gone, changeSeq: 10 })].reduce(
      (window, deleted) => receiveChange(window, change(deleted)).window,
      catching(),
    )

    const done = finishCatchUp(during, {
      posts: [post(3, { changeSeq: 7, body: '編集後' }), post(6), post(8)],
      users: {},
      lastSeq: 8,
    })

    expect(seqs(done.window)).toEqual([1, 2, 4, 5, 8])
    expect(done.window.appliedSeq).toBe(10)
  })

  test('取るのに失敗したら_番号を進めず_次に届いたときに取り直す', () => {
    const failed = failCatchUp(catching())
    expect(failed.appliedSeq).toBe(5)

    expect(receiveChange(failed, change(post(9))).fetchSince).toBe(5)
  })
})

describe('消えた投稿と返信', () => {
  const deleted = { body: null, deletedAt: '2026-12-27T00:01:00Z' }

  test('返信のない投稿が消えたら_一覧から外す', () => {
    const { window } = receiveChange(shown(), change(post(3, { ...deleted, changeSeq: 6 })))

    expect(seqs(window)).toEqual([1, 2, 4, 5])
    expect(window.appliedSeq).toBe(6)
  })

  test('返信のある投稿が消えたら_本文のない形で残す', () => {
    const gone = post(3, { ...deleted, changeSeq: 6, replyCount: 2 })

    const { window } = receiveChange(shown(), change(gone))

    expect(window.posts[2]).toEqual(gone)
  })

  test('返信は本体に足さず_番号だけ進める', () => {
    const { window } = receiveChange(shown(), change(post(6, { parentId: 10 })))

    expect(seqs(window)).toEqual([1, 2, 3, 4, 5])
    expect(window.appliedSeq).toBe(6)
  })
})

describe('一部だけを出しているとき', () => {
  test('まだ読んでいない古い投稿の変更は_足さない（あいだが抜けて見えるため）', () => {
    const window = shown({ posts: [post(4), post(5)], hasBefore: true })

    const result = receiveChange(window, change(post(1, { changeSeq: 6 })))

    expect(seqs(result.window)).toEqual([4, 5])
    expect(result.window.appliedSeq).toBe(6)
  })

  test('過去を読んでいる間の新しい投稿は_足さずに番号を進める', () => {
    const window = shown({ hasAfter: true })

    const result = receiveChange(window, change(post(6)))

    expect(seqs(result.window)).toEqual([1, 2, 3, 4, 5])
    expect(result.window.appliedSeq).toBe(6)
  })

  test('1件も出していないチャンネルに_初めての投稿が届く', () => {
    const { window } = receiveChange(shown({ posts: [], appliedSeq: 0 }), change(post(1)))

    expect(seqs(window)).toEqual([1])
  })
})

test('人の表示は_画面・差分・途中で届いた知らせの順に_新しいもので上書きする', () => {
  const named = (displayName: string) => ({ displayName, avatarUrl: null, deleted: false })
  const window = shown({ users: { '7': named('画面'), '8': named('画面'), '9': named('画面') } })
  const during = receiveChange(window, { ...change(post(8)), users: { '8': named('途中') } }).window

  const done = finishCatchUp(during, {
    posts: [post(6), post(7), post(8)],
    users: { '7': named('差分'), '8': named('差分') },
    lastSeq: 8,
  })

  expect(done.window.users).toEqual({
    '7': named('差分'),
    '8': named('途中'),
    '9': named('画面'),
  })
})

test('一緒に届いた人の表示を_重ねる', () => {
  const alice = { displayName: 'アリス', avatarUrl: null, deleted: false }
  const bob = { displayName: 'ボブ', avatarUrl: null, deleted: false }
  const window = shown({ users: { '7': { ...alice, displayName: '前の名前' } } })

  const result = receiveChange(window, { ...change(post(6)), users: { '7': alice, '8': bob } })

  expect(result.window.users).toEqual({ '7': alice, '8': bob })
})

/** サーバーから取った一覧 */
function page(numbers: number[], overrides: Partial<PostPage> = {}): PostPage {
  return {
    posts: numbers.map((seq) => post(seq)),
    users: {},
    lastSeq: numbers.at(-1) ?? 0,
    hasBefore: false,
    hasAfter: false,
    ...overrides,
  }
}

test('開いたときは_一緒に返る lastSeq を反映済みの番号にする', () => {
  const window = openWindow(page([4, 5], { lastSeq: 9, hasBefore: true }))

  expect(seqs(window)).toEqual([4, 5])
  expect(window).toMatchObject({ appliedSeq: 9, hasBefore: true, hasAfter: false, catchUp: null })
})

describe('続き（古い投稿）を読み込む', () => {
  test('AC-F39-1 前に足し_番号は変えない。最初まで読んだら_もう続きがない', () => {
    const window = shown({ posts: [post(4), post(5)], hasBefore: true })

    const added = addBefore(window, page([1, 2, 3], { lastSeq: 9 }), 4)

    expect(seqs(added)).toEqual([1, 2, 3, 4, 5])
    expect(added).toMatchObject({ appliedSeq: 5, hasBefore: false })
  })

  test('待っている間に出ている投稿が入れ替わっていたら_足さない（あいだが抜けるため）', () => {
    const window = shown({ posts: [post(80), post(81)], hasBefore: true })

    // 4番より前を取っていた
    expect(addBefore(window, page([1, 2, 3]), 4)).toBe(window)
  })

  test('人の表示は_画面にあるほうを残す（届いた知らせのほうが新しいため）', () => {
    const named = (displayName: string) => ({ displayName, avatarUrl: null, deleted: false })
    const window = shown({ posts: [post(4)], hasBefore: true, users: { '7': named('今') } })

    const added = addBefore(
      window,
      page([1], { users: { '7': named('前'), '8': named('ボブ') } }),
      4,
    )

    expect(added.users).toEqual({ '7': named('今'), '8': named('ボブ') })
  })
})

describe('取りこぼしを_最新の一覧で補う', () => {
  test('今の投稿と重なっていれば_足す', () => {
    const result = refreshLatest(shown(), page([4, 5, 6, 7], { hasBefore: true }))

    expect(seqs(result.window)).toEqual([1, 2, 3, 4, 5, 6, 7])
    expect(result.window).toMatchObject({ appliedSeq: 7, hasBefore: false })
  })

  test('まだ1件もなければ_最新の一覧がそのまま出る', () => {
    const result = refreshLatest(shown({ posts: [], appliedSeq: 0 }), page([1, 2]))

    expect(seqs(result.window)).toEqual([1, 2])
  })

  test('重なっていなければ_最新に入れ替える（あいだの抜けを隠さないため）', () => {
    const during = receiveChange(shown(), change(post(82))).window

    const result = refreshLatest(during, page([80, 81], { hasBefore: true }))

    // 取っている間に届いた 82 番も残る
    expect(seqs(result.window)).toEqual([80, 81, 82])
    expect(result.window).toMatchObject({ appliedSeq: 82, hasBefore: true, catchUp: null })
    expect(result.fetchSince).toBeNull()
  })
})
