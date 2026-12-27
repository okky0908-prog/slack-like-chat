import { Link } from 'react-router'
import type { Post, UserSummary } from '../lib/api/client'
import { formatDateTime } from '../lib/datetime'
import type { Place } from '../lib/places'
import { excerpt } from '../lib/search'
import styles from './PostLink.module.css'

/** 投稿の場所・人・時刻・本文の一部。押すと、その投稿を開く（返信ならスレッドも開く） */
export function PostLink({
  workspaceId,
  post,
  author,
  place,
  q = '',
  kind,
  unread = false,
}: {
  workspaceId: number
  post: Post
  author: UserSummary
  /** サイドバーを読めなかったときは、分からない */
  place: Place | undefined
  /** 目立たせる言葉 */
  q?: string
  /** 先頭に出す種類。出すときは、終わりの「返信」を出さない */
  kind?: string
  unread?: boolean
}) {
  const thread = post.parentId === null ? '' : `thread=${post.parentId}&`
  const where = [
    kind,
    place?.label,
    author.displayName,
    formatDateTime(post.createdAt),
    kind === undefined && post.parentId !== null && '返信',
  ]
  return (
    <Link
      className={styles.result}
      to={`/w/${workspaceId}/${place?.kind ?? 'c'}/${post.conversationId}?${thread}post=${post.id}`}
    >
      <span className={styles.where}>
        {unread && <span className={styles.unread}>未読</span>}
        {where.filter(Boolean).join('・')}
      </span>
      <span>
        {excerpt(post.body ?? '', q).map((part, i) =>
          // oxlint-disable-next-line react/no-array-index-key -- 並びが変わらない
          part.hit ? <mark key={i}>{part.text}</mark> : <span key={i}>{part.text}</span>,
        )}
        {post.attachments.length > 0 && (
          <span className={styles.where}> 添付 {post.attachments.length}件</span>
        )}
      </span>
    </Link>
  )
}
