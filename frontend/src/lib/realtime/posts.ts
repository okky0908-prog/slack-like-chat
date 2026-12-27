import type { Post, PostPage, Users } from '../api/client'

/*
 * 届いた投稿の扱い（docs/api.md 5.1、docs/test-plan.md 5.2）。通信も画面も持たない計算だけ。
 * 番号は2種類ある：seq は並び順（変わらない）、changeSeq は最後に変わったときの番号（抜けの確認と、新しいほうの見分け）
 */

/** `post.changed` の data（docs/api.md 4.3） */
export interface PostChanged {
  /** 自分の操作の応答から作ったものにはない */
  workspaceId?: number
  conversationId: number
  changeSeq: number
  post: Post
  /** 返信・返信の削除で、返信の数の変わった元の投稿 */
  root?: Post | null
  users: Users
}

/** 1つの会話の本体か、1つのスレッドの、画面に出している投稿 */
export interface PostWindow {
  /** スレッドなら、元の投稿。本体なら null */
  root: Post | null
  /** 本体の投稿か、スレッドの返信。seq の小さい順 */
  posts: Post[]
  users: Users
  /** 反映済みの番号。初めの値は、一覧と一緒に返る lastSeq */
  appliedSeq: number
  /** 読み込んだ範囲の前・後ろに、まだ投稿があるか */
  hasBefore: boolean
  hasAfter: boolean
  /** hasAfter の間に、新しい投稿が届いた。まだ出していない */
  hasNew?: boolean
  /** 差分を取っている間に届いた、反映済みより先の変更。取っていなければ null */
  catchUp: PostChanged[] | null
}

/** 差分（`GET /api/conversations/{c}/changes?since=`）か、最新の一覧 */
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
  if (post.id === window.root?.id) {
    // 消えても、返信を読んでいる途中なので残す
    return post.changeSeq > window.root.changeSeq ? { ...window, root: post } : window
  }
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
  const isElsewhere = post.parentId !== (window.root?.id ?? null)
  if (!isNew || isElsewhere || isGone(post)) {
    return window
  }
  if (!isInRange(window, post.seq)) {
    // 変更番号と同じように進む seq が反映済みより先なら、編集ではなく新しい投稿
    return window.hasAfter && post.seq > window.appliedSeq ? { ...window, hasNew: true } : window
  }
  return { ...window, posts: [...window.posts, post].sort((a, b) => a.seq - b.seq) }
}

/** 知らせの中の、変わった投稿 */
const changedPosts = ({ post, root }: PostChanged) => (root ? [post, root] : [post])

/** `post.changed` が届いた */
export function receiveChange(current: PostWindow, change: PostChanged): SyncResult {
  const { changeSeq } = change
  const window = {
    ...changedPosts(change).reduce(applyPost, current),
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
  const window = [...changes.posts, ...received.flatMap(changedPosts)].reduce(applyPost, current)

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

/** 開いたとき。最新の一覧から始める。スレッドの一覧には、元の投稿（root）がある */
export function openWindow(page: PostPage & { root?: Post }): PostWindow {
  return {
    root: page.root ?? null,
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

/** 下の続きを後ろに足す。addBefore の逆 */
export function addAfter(window: PostWindow, page: PostPage, after?: number): PostWindow {
  if (window.posts.at(-1)?.seq !== after) {
    return window
  }
  return {
    ...window,
    posts: [...window.posts, ...page.posts],
    users: { ...page.users, ...window.users },
    // 出しているものがなければ、足した一覧がすべてになる
    hasBefore: after === undefined ? page.hasBefore : window.hasBefore,
    hasAfter: page.hasAfter,
    hasNew: page.hasAfter && window.hasNew,
  }
}

/** 最新の一覧に入れ替える。`page` は、反映済みの番号より古くないもの。差分を取っている途中なら、そのまま続ける */
export function showLatest(window: PostWindow, page: PostPage & { root?: Post }): PostWindow {
  return {
    ...openWindow(page),
    users: { ...window.users, ...page.users },
    catchUp: window.catchUp,
  }
}

/**
 * 差分が多すぎて取れなかったので、取り直した一覧に入れ替える。取っている間に届いたものは重ねる。
 * 前から出している投稿とつながっていても残さない（その間の編集・削除が抜けているかもしれないため）
 */
export function replaceWithLatest(
  window: PostWindow,
  page: PostPage & { root?: Post },
): SyncResult {
  return finishCatchUp({ ...openWindow(page), catchUp: window.catchUp }, page)
}
