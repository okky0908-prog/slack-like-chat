import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import type { Attachment, Mention } from '../lib/api/client'
import { formatDateTime, formatFullDateTime, formatTime } from '../lib/datetime'
import { isBlank } from '../lib/postBody'
import { AttachmentList } from './AttachmentList'
import { Avatar } from './Avatar'
import { MarkdownBody } from './MarkdownBody'
import personStyles from './PersonDialog.module.css'
import styles from './PostItem.module.css'

interface Props {
  /** 送れていない投稿にはない */
  postId?: number
  /** URL で開いた投稿か。短い時間だけ目立たせる */
  highlighted?: boolean
  author: { displayName: string; avatarUrl: string | null }
  /** 名前を押したとき（D-08） */
  onOpenAuthor?: () => void
  /** ISO 8601 */
  createdAt: string
  /** 消えた投稿なら null */
  body: string | null
  /** 送れていない投稿では、まだ分からない */
  mentions?: Mention[]
  attachments?: Attachment[]
  edited?: boolean
  /** 編集の欄。編集していなければ null */
  editor?: ReactNode
  /** 付いたリアクションと、選ぶ候補 */
  reactions?: ReactNode
  /** 相手の既読（F-62） */
  readers?: ReactNode
  /** 返信の数と、最後の返信の時刻（ISO 8601）。返信がなければ渡さない */
  replies?: { count: number; lastAt: string | null }
  /** 使えない操作は渡さない（docs/screens.md 3.2 の表）。スレッドの中では、スレッドを開く操作（onReply）はない */
  onReact?: () => void
  /** リアクションの候補を開いているか */
  reacting?: boolean
  onReply?: () => void
  onUnreadFrom?: () => void
  onEdit?: () => void
  onDelete?: () => void
  sending?: boolean
  failed?: false | { onResend: () => void; onCancel: () => void }
}

/** 送れていない投稿のメンション。描き直しで変わらないように、1つを使い回す */
const NO_MENTIONS: Mention[] = []

/** 投稿の1件（docs/screens.md 3.2） */
export function PostItem({
  postId,
  highlighted = false,
  author,
  onOpenAuthor,
  createdAt,
  body,
  mentions = NO_MENTIONS,
  attachments = [],
  edited = false,
  editor = null,
  reactions,
  readers,
  replies,
  onReact,
  reacting = false,
  onReply,
  onUnreadFrom,
  onEdit,
  onDelete,
  sending = false,
  failed = false,
}: Props) {
  const isEditing = editor !== null
  const actions = useRef<HTMLDivElement>(null)
  const wasEditing = useRef(isEditing)
  // 編集を終えたら、編集のボタンへ戻す。保存を待つ間にほかの場所へ移っていたら、動かさない
  useEffect(() => {
    if (wasEditing.current && !isEditing && document.activeElement === document.body) {
      actions.current?.querySelector<HTMLElement>('[data-edit]')?.focus()
    }
    wasEditing.current = isEditing
  }, [isEditing])
  return (
    <article
      className={styles.post}
      data-post-id={postId}
      data-highlight={highlighted || undefined}
    >
      <Avatar displayName={author.displayName} avatarUrl={author.avatarUrl} />
      <div className={styles.main}>
        <div className={styles.head}>
          {onOpenAuthor ? (
            <button type="button" className={personStyles.nameButton} onClick={onOpenAuthor}>
              {author.displayName}
            </button>
          ) : (
            <span className={styles.name}>{author.displayName}</span>
          )}
          <time dateTime={createdAt} title={formatFullDateTime(createdAt)}>
            {formatTime(createdAt)}
          </time>
          {edited && <span className={styles.note}>（編集済み）</span>}
          {sending && <span className={styles.note}>送信中…</span>}
          {readers}
        </div>
        {isEditing ? (
          editor
        ) : body === null ? (
          <p className={styles.deleted}>この投稿は削除されました</p>
        ) : (
          // 添付だけの投稿には、本文がない
          !isBlank(body) && (
            <div data-testid="post-body" className={sending ? styles.pale : undefined}>
              <MarkdownBody body={body} mentions={mentions} />
            </div>
          )
        )}
        {attachments.length > 0 && <AttachmentList attachments={attachments} />}
        {reactions}
        {replies && (
          <div className={styles.replies}>
            <button type="button" className="link-button" onClick={onReply}>
              返信 {replies.count}件
            </button>
            {replies.lastAt && <span>最後の返信 {formatDateTime(replies.lastAt)}</span>}
          </div>
        )}
        {failed && (
          <div className={styles.failed}>
            <span>送信できませんでした</span>
            <button type="button" className="link-button" onClick={failed.onResend}>
              送り直す
            </button>
            <button type="button" className="link-button" onClick={failed.onCancel}>
              取り消す
            </button>
          </div>
        )}
      </div>
      {!isEditing && body !== null && (onReact || onReply || onEdit || onDelete) && (
        <PostActions
          rootRef={actions}
          onReact={onReact}
          reacting={reacting}
          onReply={onReply}
          onUnreadFrom={onUnreadFrom}
          onEdit={onEdit}
          onDelete={onDelete}
        />
      )}
    </article>
  )
}

/**
 * 投稿の操作（docs/screens.md 3.2）。マウスを合わせたとき・キーボードで選んだときに出す。
 * マウスを使わない端末では「…」をいつも出し、押すと開く。どちらを出すかは CSS で決める
 */
function PostActions({
  rootRef,
  onReact,
  reacting,
  onReply,
  onUnreadFrom,
  onEdit,
  onDelete,
}: {
  rootRef: RefObject<HTMLDivElement | null>
  onReact?: () => void
  reacting: boolean
  onReply?: () => void
  onUnreadFrom?: () => void
  onEdit?: () => void
  onDelete?: () => void
}) {
  const [open, setOpen] = useState(false)
  return (
    <div ref={rootRef} className={styles.actions} data-open={open}>
      <span className={styles.buttons}>
        {onReact && (
          <button type="button" data-react aria-expanded={reacting} onClick={onReact}>
            リアクション
          </button>
        )}
        {onReply && (
          <button type="button" onClick={onReply}>
            返信する
          </button>
        )}
        {onUnreadFrom && (
          <button type="button" onClick={onUnreadFrom}>
            ここから未読にする
          </button>
        )}
        {onEdit && (
          <button type="button" data-edit onClick={onEdit}>
            編集
          </button>
        )}
        {onDelete && (
          <button type="button" onClick={onDelete}>
            削除
          </button>
        )}
      </span>
      <button
        type="button"
        className={styles.moreButton}
        aria-label="投稿の操作"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        …
      </button>
    </div>
  )
}
