import type { ActivityCounts, Post, ReadState, Sidebar } from './api/client'
import type { PostChanged } from './realtime/posts'

/*
 * サイドバーの未読（docs/api.md 3.2・5.1、F-50）。通信も画面も持たない計算だけ。
 * 数には、数えたときの会話の番号（lastSeq）が付いている。それより後の投稿だけを足すので、二重に数えない
 */

/** 数の上限。サーバーも、ここまでしか数えない */
const LIMIT = 100

/** 出す数。99を超えたら「99+」 */
export function unreadLabel(count: number) {
  return count >= LIMIT ? '99+' : String(count)
}

/** 未読になる投稿：他人の、本体の、新しい投稿 */
export function isUnreadPost(post: Post, meId: number | undefined) {
  return (
    post.seq === post.changeSeq &&
    post.parentId === null &&
    post.deletedAt === null &&
    post.authorId !== meId
  )
}

/** 消えると、未読の数が減るかもしれない投稿 */
export function isUnreadGone(post: Post, meId: number | undefined) {
  return post.deletedAt !== null && post.parentId === null && post.authorId !== meId
}

/** 編集で自分へのメンションが足されたかもしれない投稿。読んだ位置より前だと、位置を送るだけでは既読にならない */
export function isEditedMention(post: Post, meId: number | undefined) {
  return (
    post.editedAt !== null && post.authorId !== meId && post.mentions.some((m) => m.userId === meId)
  )
}

export interface Counted {
  sidebar: Sidebar
  /** 手元では数えられないので、サイドバーを取り直す */
  stale: boolean
}

interface Entry {
  unreadCount: number
  lastSeq: number
}

function find(sidebar: Sidebar, conversationId: number): Entry | undefined {
  const channel = sidebar.channels.find((c) => c.conversationId === conversationId)
  return channel
    ? { unreadCount: channel.hasUnread ? 1 : 0, lastSeq: channel.lastSeq }
    : sidebar.dms.find((d) => d.conversationId === conversationId)
}

function replace(sidebar: Sidebar, conversationId: number, { unreadCount, lastSeq }: Entry) {
  return {
    ...sidebar,
    channels: sidebar.channels.map((c) =>
      c.conversationId === conversationId ? { ...c, hasUnread: unreadCount > 0, lastSeq } : c,
    ),
    dms: sidebar.dms.map((d) =>
      d.conversationId === conversationId ? { ...d, unreadCount, lastSeq } : d,
    ),
  }
}

/** 届いた投稿を数える */
export function countPost(
  sidebar: Sidebar,
  { conversationId, changeSeq, post }: PostChanged,
  meId: number | undefined,
): Counted {
  const entry = find(sidebar, conversationId)
  if (entry === undefined || changeSeq <= entry.lastSeq) {
    return { sidebar, stale: false }
  }
  const added = isUnreadPost(post, meId) ? 1 : 0
  return {
    sidebar: replace(sidebar, conversationId, {
      unreadCount: Math.min(entry.unreadCount + added, LIMIT),
      lastSeq: changeSeq,
    }),
    // 番号が飛んだら、間に数えていない投稿があるかもしれない
    stale: changeSeq > entry.lastSeq + 1 || (entry.unreadCount > 0 && isUnreadGone(post, meId)),
  }
}

/** 読んだ位置が変わった（`read.changed`） */
export function applyRead(sidebar: Sidebar, read: ReadState): Counted {
  const entry = find(sidebar, read.conversationId)
  if (entry === undefined) {
    return { sidebar, stale: false }
  }
  if (read.lastSeq < entry.lastSeq) {
    // サーバーが数えたあとに、投稿が届いている
    return { sidebar, stale: true }
  }
  return { sidebar: replace(sidebar, read.conversationId, read), stale: false }
}

/** 最後まで読んだ。サーバーの応答を待つと、開いている会話に一瞬印が付くので、先に消す */
export function clearUnread(sidebar: Sidebar, conversationId: number): Sidebar {
  const entry = find(sidebar, conversationId)
  return entry === undefined || entry.unreadCount === 0
    ? sidebar
    : replace(sidebar, conversationId, { ...entry, unreadCount: 0 })
}

/** 「メンションと返信」の数が変わった（`activity.changed`） */
export function applyActivity(sidebar: Sidebar, counts: ActivityCounts): Sidebar {
  const { conversationId, mentionCount, activityUnreadCount } = counts
  return {
    ...sidebar,
    activityUnreadCount,
    channels: sidebar.channels.map((c) =>
      c.conversationId === conversationId ? { ...c, mentionCount } : c,
    ),
  }
}

/** タブに出す数（docs/features.md 6章） */
export function tabCount(sidebar: Sidebar | undefined) {
  return sidebar === undefined
    ? 0
    : sidebar.dms.reduce((sum, d) => sum + d.unreadCount, sidebar.activityUnreadCount)
}
