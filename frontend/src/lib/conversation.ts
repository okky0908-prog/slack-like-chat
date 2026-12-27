import type { Post, PostChanges, PostPage, UserSummary } from './api/client'
import {
  addBefore,
  failCatchUp,
  finishCatchUp,
  openWindow,
  receiveChange,
  replaceWithLatest,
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
}

/** 1つの会話の本体か、1つのスレッドの投稿。取得と、届いた知らせを組み合わせる。計算は realtime/posts.ts */
export interface Conversation {
  getState: () => ConversationState
  subscribe: (listener: () => void) => () => void
  /** 初めの取得。失敗したら、もう一度呼ぶとやり直す */
  load: () => void
  /** 続き（古い投稿）を取る。読んでいる間・もう続きがないときは何もしない */
  loadBefore: () => void
  /** 投稿の知らせか、自分の投稿の応答が届いた */
  receive: (change: PostChanged) => void
  /** 人の表示名・アバターが変わった。過去の投稿の表示も変わる（AC-F03-1） */
  changeUser: (userId: number, user: UserSummary) => void
  /** 取りこぼしたかもしれない（つながった、など）ので、差分を取る */
  catchUp: () => void
}

/** 続きの一覧が古いときに、取り直す回数。サーバーの番号は減らないので、ふつうは1〜2回で終わる */
const MAX_BEFORE_ATTEMPTS = 3

export function createConversation(
  getPosts: (before?: number) => Promise<PostPage & { root?: Post }>,
  getChanges: (since: number) => Promise<PostChanges>,
): Conversation {
  let state: ConversationState = {
    window: null,
    error: null,
    loadingBefore: false,
    beforeError: null,
  }
  const listeners = new Set<() => void>()
  let loading = false
  /** 初めの取得の間に届いた知らせ。取り終えてから反映する */
  let early: PostChanged[] = []
  /** 今の取得が終わったら、もう一度取る */
  let again = false

  function set(change: Partial<ConversationState>) {
    state = { ...state, ...change }
    for (const listener of listeners) {
      listener()
    }
  }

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
      const page = await getPosts()
      set({ window: openWindow(page) })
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
        const page = await getPosts()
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
   * 続きを取る。待っている間に反映した変更（まだ出していない投稿の編集・削除）が入っていない一覧なら、取り直す。
   * そのまま足すと、変わる前の投稿が残り、反映済みの番号は先へ進んでいるので、あとからも直らないため
   */
  async function getBefore(before?: number): Promise<PostPage> {
    for (let attempt = 1; attempt <= MAX_BEFORE_ATTEMPTS; attempt++) {
      const page = await getPosts(before)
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
      const page = await getBefore(before)
      set({ window: addBefore(state.window!, page, before) })
      // 足した古い投稿を読み上げないよう、画面に出てから「読んでいる間」を終える（components/PostList の aria-live）
      setTimeout(() => set({ loadingBefore: false }))
    } catch (beforeError) {
      set({ loadingBefore: false, beforeError })
    }
  }

  return {
    getState: () => state,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    load: () => void load(),
    loadBefore: () => void loadBefore(),
    receive,
    changeUser,
    catchUp,
  }
}
