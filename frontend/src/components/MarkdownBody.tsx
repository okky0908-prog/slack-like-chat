import { memo, use, type ReactNode } from 'react'
import type { Components } from 'react-markdown'
import type { Mention } from '../lib/api/client'
import { renderMarkdown } from '../lib/markdown'
import { MentionContext } from './MentionContext'
import styles from './MarkdownBody.module.css'

/** メンション（F-37）。今の表示名で出し、押すと紹介（D-08）を開く */
function UserMention({
  'data-user-id': userId,
  children,
}: {
  'data-user-id': number
  children?: ReactNode
}) {
  const { users, meId, onOpenPerson } = use(MentionContext)!
  const user = users?.[userId]
  if (user === undefined) {
    return children
  }
  return (
    <button
      type="button"
      className={styles.mention}
      data-me={userId === meId || undefined}
      onClick={() => onOpenPerson({ id: userId, ...user })}
    >
      @{user.displayName}
    </button>
  )
}

// 型は HTML の要素の名前しか受け取らないので、合わせる
const COMPONENTS = { 'user-mention': UserMention } as Components

/** 投稿の本文（F-34）。読むのに時間がかかるので、本文が変わったときだけ読み直す */
export const MarkdownBody = memo(function MarkdownBody({
  body,
  mentions,
}: {
  body: string
  mentions: Mention[]
}) {
  const content = renderMarkdown(body, mentions, COMPONENTS)
  return content === null ? (
    <p className={styles.plain}>{body}</p>
  ) : (
    <div className={styles.markdown}>{content}</div>
  )
})
