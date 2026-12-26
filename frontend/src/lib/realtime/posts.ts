import type { Post, PostPage, Users } from '../api/client'

/*
 * 届いた投稿の扱い（docs/api.md 5.1、docs/test-plan.md 5.2）。通信も画面も持たない計算だけ。
 * 番号は2種類ある：seq は並び順（変わらない）、changeSeq は最後に変わったときの番号（抜けの確認と、新しいほうの見分け）
 */

/** `post.changed` の data（docs/api.md 4.3） */
export interface PostChanged {
  conversationId: number
  changeSeq: number
  post: Post
  users: Users
}

/** 1つの会話の、画面に出している投稿 */
export interface PostWindow {
  /** 本体の投稿。seq の小さい順 */
  posts: Post[]
  users: Users
  /** 反映済みの番号。初めの値は、一覧と一緒に返る lastSeq */
  appliedSeq: number
  /** 読み込んだ範囲の前・後ろに、まだ投稿があるか */
  hasBefore: boolean
  hasAfter: boolean
  /** 差分を取っている間に届いた、反映済みより先の変更。取っていなければ null */
  catchUp: PostChanged[] | null
}

/** 差分（`GET /api/conversations/{c}/changes?since=`） */
export interface Changes {
  posts: Post[]
  users: Users
  lastSeq: number
}

export interface SyncResult {
  window: PostWindow
  /** 差分を取り始めるなら、その起点の番号。取らないなら null */
  fetchSince: number | null
}

/** 一覧から消える投稿。返信のある投稿は、消えても「削除されました」の形で残る */
function isGone(post: Post) {
  return post.deletedAt !== null && post.replyCount === 0
}

/** 読み込んだ範囲に入るか。範囲の外に足すと、あいだの投稿が抜けて見える */
function isInRange(window: PostWindow, seq: number) {
  const first = window.posts.at(0)?.seq ?? Infinity
  const last = window.posts.at(-1)?.seq ?? -Infinity
  return (!window.hasBefore || seq > first) && (!window.hasAfter || seq < last)
}

/** 投稿を1件反映する。画面のものより古ければ何もしない */
function applyPost(window: PostWindow, post: Post): PostWindow {
  const shown = window.posts.find((p) => p.id === post.id)
  if (shown !== undefined) {
    if (post.changeSeq <= shown.changeSeq) {
      return window
    }
    const posts = isGone(post)
      ? window.posts.filter((p) => p.id !== post.id)
      : window.posts.map((p) => (p.id === post.id ? post : p))
    return { ...window, posts }
  }
  // 反映済み以下で一覧にないものは、もう消えた投稿か範囲の外。足すと、消えた投稿が戻ってしまう
  const isNew = post.changeSeq > window.appliedSeq
  if (!isNew || post.parentId !== null || isGone(post) || !isInRange(window, post.seq)) {
    return window
  }
  return { ...window, posts: [...window.posts, post].sort((a, b) => a.seq - b.seq) }
}

/** `post.changed` が届いた */
export function receiveChange(current: PostWindow, change: PostChanged): SyncResult {
  const { changeSeq, post } = change
  const window = {
    ...applyPost(current, post),
    users: { ...current.users, ...change.users },
  }
  if (changeSeq <= window.appliedSeq) {
    return { window, fetchSince: null }
  }
  if (window.catchUp !== null) {
    return { window: { ...window, catchUp: [...window.catchUp, change] }, fetchSince: null }
  }
  if (changeSeq === window.appliedSeq + 1) {
    return { window: { ...window, appliedSeq: changeSeq }, fetchSince: null }
  }
  return { window: { ...window, catchUp: [change] }, fetchSince: window.appliedSeq }
}

/**
 * 差分を取り終えた。番号は、取った差分と途中で届いた変更が、続いているところまで進める。
 * まだ飛んでいれば（途中で届いた変更の手前が抜けている）、進めたところからもう一度取る
 */
export function finishCatchUp(current: PostWindow, changes: Changes): SyncResult {
  const received = (current.catchUp ?? []).toSorted((a, b) => a.changeSeq - b.changeSeq)
  // 途中で届いた変更を、差分のあとにもう一度重ねる。差分のほうが古いと、途中で消えた投稿を足してしまうため
  const window = [...changes.posts, ...received.map((change) => change.post)].reduce(
    applyPost,
    current,
  )

  let appliedSeq = Math.max(current.appliedSeq, changes.lastSeq)
  // 人の表示も、画面・差分・途中で届いた知らせの順に、新しいもので上書きする
  let users = { ...current.users, ...changes.users }
  for (const change of received) {
    users = { ...users, ...change.users }
    if (change.changeSeq === appliedSeq + 1) {
      appliedSeq = change.changeSeq
    }
  }
  const ahead = received.filter((change) => change.changeSeq > appliedSeq)
  return {
    window: {
      ...window,
      users,
      appliedSeq,
      catchUp: ahead.length > 0 ? ahead : null,
    },
    fetchSince: ahead.length > 0 ? appliedSeq : null,
  }
}

/** 差分を取れなかった。番号は進めないので、次の変更か、取りこぼしの確認（docs/api.md 5.2）で取り直す */
export function failCatchUp(window: PostWindow): PostWindow {
  return { ...window, catchUp: null }
}

/** 開いたとき。最新の一覧から始める */
export function openWindow(page: PostPage): PostWindow {
  return {
    posts: page.posts,
    users: page.users,
    appliedSeq: page.lastSeq,
    hasBefore: page.hasBefore,
    hasAfter: page.hasAfter,
    catchUp: null,
  }
}

/**
 * 続き（古い投稿）を前に足す。`before` は、取り始めたときの一番古い投稿の seq。
 * 待っている間に画面の投稿が入れ替わっていたら、あいだが抜けるので足さない
 */
export function addBefore(window: PostWindow, page: PostPage, before?: number): PostWindow {
  if (window.posts.at(0)?.seq !== before) {
    return window
  }
  return {
    ...window,
    posts: [...page.posts, ...window.posts],
    users: { ...page.users, ...window.users },
    hasBefore: page.hasBefore,
  }
}

/**
 * 取りこぼしを、最新の一覧で補う（差分の API は段階2 の9本目で作る。それまでの代わり）。
 * 今の投稿とつながっていれば足し、離れていれば、抜けを隠さないように最新へ入れ替える
 */
export function refreshLatest(window: PostWindow, page: PostPage): SyncResult {
  // 反映済みの番号までは、画面にそろっている。途中で届いた投稿は、あいだが抜けているかもしれないので当てにしない
  const connected = page.posts.some((post) => post.seq <= window.appliedSeq)
  return connected
    ? finishCatchUp(window, page)
    : finishCatchUp({ ...openWindow(page), catchUp: window.catchUp }, page)
}
