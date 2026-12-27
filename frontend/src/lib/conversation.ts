import type { PageRange, Post, PostChanges, PostPage, ReadCounts, UserSummary } from './api/client'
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
  type SyncResult,
} from './realtime/posts'

export interface ConversationState {
  /** 出している投稿。初めの取得が終わるまで null */
  window: PostWindow | null
  /** 初めの取得の失敗 */
  error: unknown
  loadingBefore: boolean
  /** 続き（古い投稿）の取得の失敗 */
  beforeError: unknown
  loadingAfter: boolean
  /** 下の続き（新しい投稿）か、最新の取得の失敗 */
  afterError: unknown
  /** 最新へ移った回数。増えたら、画面は一番下を出す */
  jumps: number
  /** 開いたときに読んでいた位置 */
  readSeq: number
  /** 「ここから未読」の線を引く場所（この seq から後の、初めの投稿の上）。開いている間は動かさない */
  unreadFrom: number | null
  /** 自分の投稿の、読んだ人の数 */
  readCounts: ReadCounts
}

/** 1つの会話の本体か、1つのスレッドの投稿。取得と、届いた知らせを組み合わせる。計算は realtime/posts.ts */
export interface Conversation {
  getState: () => ConversationState
  subscribe: (listener: () => void) => () => void
  /** 初めの取得。失敗したら、もう一度呼ぶとやり直す */
  load: () => void
  /** 続き（古い投稿）を取る。読んでいる間・もう続きがないときは何もしない */
  loadBefore: () => void
  /** 下の続き（新しい投稿）を取る。読んでいる間・もう続きがないときは何もしない */
  loadAfter: () => void
  /** 下に続きがあれば、最新の一覧に入れ替える */
  showLatest: () => void
  /** 投稿の知らせか、自分の投稿の応答が届いた */
  receive: (change: PostChanged) => void
  /** 人の表示名・アバターが変わった。過去の投稿の表示も変わる（AC-F03-1） */
  changeUser: (userId: number, user: UserSummary) => void
  /** 「ここから未読にする」を選んだ */
  setUnreadFrom: (seq: number) => void
  /** 自分の投稿が読まれた。前後して届くことがあるので、大きいほうを残す（docs/api.md 4.3） */
  addReadCounts: (counts: ReadCounts) => void
  /** 読んだ人の一覧を取ったので、その人数に合わせる（いなくなった人の分だけ減ることがある） */
  setReadCount: (postId: number, count: number) => void
  /** 取りこぼしたかもしれない（つながった、など）ので、差分を取る */
  catchUp: () => void
}

/** 続きの一覧が古いときに、取り直す回数。サーバーの番号は減らないので、ふつうは1〜2回で終わる */
const MAX_ATTEMPTS = 3

/** @param target 初めに出す場所（seq）。その前後を取る。なければ、未読の始まりか最新 */
export function createConversation(
  fetchPosts: (range?: PageRange) => Promise<PostPage & { root?: Post }>,
  fetchChanges: (since: number) => Promise<PostChanges>,
  target?: number,
): Conversation {
  let state: ConversationState = {
    window: null,
    error: null,
    loadingBefore: false,
    beforeError: null,
    loadingAfter: false,
    afterError: null,
    jumps: 0,
    readSeq: 0,
    unreadFrom: null,
    readCounts: {},
  }
  const listeners = new Set<() => void>()
  let loading = false
  /** 初めの取得の間に届いた知らせ。取り終えてから反映する */
  let early: PostChanged[] = []
  /** 今の取得が終わったら、もう一度取る */
  let again = false
  let jumping = false

  const around = (seq?: number) => (seq === undefined ? undefined : { around: seq })

  function set(change: Partial<ConversationState>) {
    state = { ...state, ...change }
    for (const listener of listeners) {
      listener()
    }
  }

  function addReadCounts(counts: ReadCounts) {
    const readCounts = { ...state.readCounts }
    for (const [id, count] of Object.entries(counts)) {
      readCounts[id] = Math.max(count, readCounts[id] ?? 0)
    }
    set({ readCounts })
  }

  async function withReadCounts<T extends { readCounts?: ReadCounts }>(fetched: Promise<T>) {
    const found = await fetched
    if (found.readCounts) {
      addReadCounts(found.readCounts)
    }
    return found
  }
  const getPosts = (range?: PageRange) => withReadCounts(fetchPosts(range))
  const getChanges = (since: number) => withReadCounts(fetchChanges(since))

  function apply({ window, fetchSince }: SyncResult) {
    set({ window })
    if (fetchSince !== null) {
      void refresh()
    }
  }

  function receive(change: PostChanged) {
    if (state.window === null) {
      early.push(change)
    } else {
      apply(receiveChange(state.window, change))
    }
  }

  function changeUser(userId: number, user: UserSummary) {
    const { window } = state
    if (window !== null && userId in window.users) {
      set({ window: { ...window, users: { ...window.users, [userId]: user } } })
    }
  }

  function catchUp() {
    const { window } = state
    if (loading || (window !== null && window.catchUp !== null)) {
      again = true
    } else if (window === null) {
      void load()
    } else {
      set({ window: { ...window, catchUp: [] } })
      void refresh()
    }
  }

  function catchUpAgain() {
    if (again) {
      again = false
      catchUp()
    }
  }

  async function load() {
    if (loading) {
      return
    }
    loading = true
    set({ error: null })
    try {
      const page = await getPosts(around(target))
      const { readSeq = 0, firstUnreadSeq: unreadFrom = null } = page
      // 最新の一覧より前から未読なら、未読の始まりから読めるようにする（docs/screens.md S-20）
      const isAbove =
        target === undefined &&
        unreadFrom !== null &&
        page.hasBefore &&
        page.posts.every((p) => p.seq > unreadFrom)
      const opened = isAbove ? await getPosts(around(unreadFrom)) : page
      set({ window: openWindow(opened), readSeq, unreadFrom })
    } catch (error) {
      set({ error })
    }
    loading = false
    if (state.window !== null) {
      const changes = early
      early = []
      changes.forEach(receive)
      catchUpAgain()
    }
  }

  /** 差分を取る。window.catchUp が null でない間（取っている間）に届いた知らせは、そこにたまる */
  async function refresh() {
    // 取っている間も、出している投稿はなくならず、反映済みの番号も進まない
    const shown = () => state.window!
    try {
      const changes = await getChanges(shown().appliedSeq)
      if (changes.tooMany) {
        // 古い投稿を読んでいれば、見ているあたりを取り直す
        const { posts, hasAfter } = shown()
        const middle = hasAfter ? posts.at(Math.floor(posts.length / 2))?.seq : undefined
        const page = await getPosts(around(middle))
        apply(replaceWithLatest(shown(), page))
      } else {
        apply(finishCatchUp(shown(), changes))
      }
    } catch {
      set({ window: failCatchUp(shown()) })
    }
    catchUpAgain()
  }

  /**
   * 続きか最新を取る。待っている間に反映した変更（まだ出していない投稿の編集・削除）が入っていない一覧なら、取り直す。
   * そのまま足すと、変わる前の投稿が残り、反映済みの番号は先へ進んでいるので、あとからも直らないため
   */
  async function getFresh(range?: PageRange) {
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      const page = await getPosts(range)
      if (page.lastSeq >= state.window!.appliedSeq) {
        return page
      }
    }
    throw new Error('続きの一覧が古いまま')
  }

  async function loadBefore() {
    const { window } = state
    if (window === null || !window.hasBefore || state.loadingBefore) {
      return
    }
    const before = window.posts.at(0)?.seq
    set({ loadingBefore: true, beforeError: null })
    try {
      const page = await getFresh({ before })
      set({ window: addBefore(state.window!, page, before) })
      // 足した古い投稿を読み上げないよう、画面に出てから「読んでいる間」を終える（components/PostList の aria-live）
      setTimeout(() => set({ loadingBefore: false }))
    } catch (beforeError) {
      set({ loadingBefore: false, beforeError })
    }
  }

  async function loadAfter() {
    const { window } = state
    if (window === null || !window.hasAfter || state.loadingAfter) {
      return
    }
    const after = window.posts.at(-1)?.seq
    set({ loadingAfter: true, afterError: null })
    try {
      const page = await getFresh({ after })
      set({ window: addAfter(state.window!, page, after) })
      // 読み上げを止めておく理由は、loadBefore と同じ
      setTimeout(() => set({ loadingAfter: false }))
    } catch (afterError) {
      set({ loadingAfter: false, afterError })
    }
  }

  async function jump() {
    if (jumping || !state.window?.hasAfter) {
      return
    }
    jumping = true
    set({ afterError: null })
    try {
      const page = await getFresh()
      set({ window: showLatest(state.window, page), jumps: state.jumps + 1 })
    } catch (afterError) {
      set({ afterError })
    }
    jumping = false
  }

  return {
    getState: () => state,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    load: () => void load(),
    loadBefore: () => void loadBefore(),
    loadAfter: () => void loadAfter(),
    showLatest: () => void jump(),
    receive,
    changeUser,
    setUnreadFrom: (unreadFrom) => set({ unreadFrom }),
    addReadCounts,
    setReadCount: (postId, count) => set({ readCounts: { ...state.readCounts, [postId]: count } }),
    catchUp,
  }
}
