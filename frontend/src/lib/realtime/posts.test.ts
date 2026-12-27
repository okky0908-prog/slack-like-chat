import { describe, expect, test } from 'vitest'
import type { Post, PostPage } from '../api/client'
import {
  addAfter,
  addBefore,
  failCatchUp,
  finishCatchUp,
  openWindow,
  receiveChange,
  replaceWithLatest,
  showLatest,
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
    mentions: [],
    attachments: [],
    reactions: [],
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
    root: null,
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

describe('下に続きがある（古い投稿の場所から開いたとき）', () => {
  const old = (overrides: Partial<PostWindow> = {}) => shown({ hasAfter: true, ...overrides })

  test('AC-F39-3 続きを後ろに足す', () => {
    const added = addAfter(old(), page([6, 7], { lastSeq: 9, hasAfter: true }), 5)

    expect(seqs(added)).toEqual([1, 2, 3, 4, 5, 6, 7])
    expect(added).toMatchObject({ appliedSeq: 5, hasAfter: true })
    expect(addAfter(added, page([]), 7).hasAfter).toBe(false)
  })

  test('待っている間に出ている投稿が入れ替わっていたら_足さない', () => {
    const window = old()

    expect(addAfter(window, page([81]), 80)).toBe(window)
  })

  test('出していた投稿がすべて消えていたら_最新の一覧になり_上の続きがあることも分かる', () => {
    const empty = old({ posts: [], hasBefore: false })

    const added = addAfter(empty, page([80, 81], { hasBefore: true }), undefined)

    expect(seqs(added)).toEqual([80, 81])
    expect(added).toMatchObject({ hasBefore: true, hasAfter: false })
  })

  test('AC-F39-4 届いた投稿は足さず_新しいものがあることだけを覚え_最新まで読んだら忘れる', () => {
    const { window } = receiveChange(old(), change(post(6)))

    expect(seqs(window)).toEqual([1, 2, 3, 4, 5])
    expect(window).toMatchObject({ appliedSeq: 6, hasNew: true })
    expect(addAfter(window, page([6]), 5).hasNew).toBe(false)
  })

  test('範囲の外の編集・削除・返信では_新しいものがあることにしない', () => {
    const window = old({ appliedSeq: 80 })
    for (const changed of [
      post(60, { changeSeq: 81, body: '編集後' }),
      post(81, { deletedAt: '2026-12-27T00:01:00Z', body: null }),
      post(81, { parentId: 10 }),
    ]) {
      expect(receiveChange(window, change(changed)).window.hasNew).toBeFalsy()
    }
  })

  test('最新へ移ると_最新の一覧に入れ替え_差分を取っている間に届いたものは残す', () => {
    const during = receiveChange(old(), change(post(82))).window

    const latest = showLatest(during, page([79, 80], { hasBefore: true }))

    expect(seqs(latest)).toEqual([79, 80])
    expect(latest).toMatchObject({ appliedSeq: 80, hasAfter: false, catchUp: during.catchUp })
  })
})

test('差分が多すぎたら_最新の一覧に入れ替え_取っている間に届いたものを重ねる', () => {
  const during = receiveChange(shown(), change(post(82))).window

  const result = replaceWithLatest(during, page([5, 80, 81], { hasBefore: true }))

  // つながっていても、前の投稿は残さない（その間の編集・削除が抜けているかもしれないため）
  expect(seqs(result.window)).toEqual([5, 80, 81, 82])
  expect(result.window).toMatchObject({ appliedSeq: 82, hasBefore: true, catchUp: null })
  expect(result.fetchSince).toBeNull()
})

describe('スレッド（F-33）', () => {
  /** 2番の投稿のスレッド。3番と5番が返信で、5番まで反映した画面 */
  const ROOT = post(2, { changeSeq: 5, replyCount: 2 })
  const reply = (seq: number, overrides: Partial<Post> = {}) =>
    post(seq, { parentId: ROOT.id, ...overrides })
  const thread = (overrides: Partial<PostWindow> = {}) =>
    shown({ posts: [reply(3), reply(5)], root: ROOT, ...overrides })
  /** 返信の知らせ。数の変わった元の投稿も一緒に届く */
  const replied = (changed: Post, root: Partial<Post>): PostChanged => ({
    ...change(changed),
    root: { ...ROOT, changeSeq: changed.changeSeq, ...root },
  })

  test('AC-F33-1 AC-F33-2 返信の知らせで_本体は返信の数だけが変わり_返信は足さない', () => {
    const { window, fetchSince } = receiveChange(shown(), replied(reply(6), { replyCount: 3 }))

    expect(seqs(window)).toEqual([1, 2, 3, 4, 5])
    expect(window.posts[1].replyCount).toBe(3)
    expect(window.appliedSeq).toBe(6)
    expect(fetchSince).toBeNull()
  })

  test('AC-F33-1 スレッドには_そのスレッドの返信だけを足し_元の投稿も直す', () => {
    const added = receiveChange(thread(), replied(reply(6), { replyCount: 3 })).window
    expect(seqs(added)).toEqual([3, 5, 6])
    expect(added.root?.replyCount).toBe(3)

    const others = [post(7), post(8, { parentId: 10 })]
    const after = others.reduce((w, p) => receiveChange(w, change(p)).window, added)
    expect(seqs(after)).toEqual([3, 5, 6])
    expect(after.appliedSeq).toBe(8)
  })

  test('AC-F33-3 返信が消えると_スレッドから除き_最後の返信が消えると_消えた元の投稿も本体から除く', () => {
    const gone = { body: null, deletedAt: '2026-12-27T01:00:00Z' }
    const inThread = receiveChange(
      thread(),
      replied(reply(5, { changeSeq: 6, ...gone }), { replyCount: 1 }),
    ).window
    expect(seqs(inThread)).toEqual([3])
    expect(inThread.root?.replyCount).toBe(1)

    const inMain = receiveChange(
      shown({ posts: [1, 2, 4].map((seq) => post(seq)) }),
      replied(reply(5, { changeSeq: 6, ...gone }), { replyCount: 0, ...gone }),
    ).window
    expect(seqs(inMain)).toEqual([1, 4])
  })

  test('スレッドを開いている間に元の投稿が消えても_元の投稿は消えた形で残す', () => {
    const deleted = post(2, { changeSeq: 6, body: null, deletedAt: '2026-12-27T01:00:00Z' })
    const { window } = receiveChange(thread({ posts: [] }), change(deleted))

    expect(window.root).toEqual(deleted)
  })

  test('古い知らせでは_元の投稿を戻さない', () => {
    const { window } = receiveChange(thread(), change(post(2, { changeSeq: 4, replyCount: 1 })))
    expect(window.root).toEqual(ROOT)
  })

  test('AC-F40-1 差分の間に届いた返信の_元の投稿の数も重ねる', () => {
    const waiting = receiveChange(thread(), replied(reply(7), { replyCount: 4 })).window
    expect(waiting.catchUp).toHaveLength(1)

    const { window } = finishCatchUp(waiting, {
      posts: [reply(6), { ...ROOT, changeSeq: 6, replyCount: 3 }],
      users: {},
      lastSeq: 6,
    })
    expect(seqs(window)).toEqual([3, 5, 6, 7])
    expect(window.root?.replyCount).toBe(4)
    expect(window.appliedSeq).toBe(7)
  })
})
