import { formatFullDateTime, formatTime } from '../lib/datetime'
import { Avatar } from './Avatar'
import styles from './PostItem.module.css'

interface Props {
  /** 送れていない投稿にはない */
  postId?: number
  author: { displayName: string; avatarUrl: string | null }
  /** ISO 8601 */
  createdAt: string
  /** 消えた投稿なら null */
  body: string | null
  sending?: boolean
  failed?: false | { onResend: () => void; onCancel: () => void }
}

/** 投稿の1件（docs/screens.md 3.2）。本文は書かれたままの文字で出す（マークダウンは段階3） */
export function PostItem({
  postId,
  author,
  createdAt,
  body,
  sending = false,
  failed = false,
}: Props) {
  return (
    <article className={styles.post} data-post-id={postId}>
      <Avatar displayName={author.displayName} avatarUrl={author.avatarUrl} />
      <div className={styles.main}>
        <div className={styles.head}>
          <span className={styles.name}>{author.displayName}</span>
          <time dateTime={createdAt} title={formatFullDateTime(createdAt)}>
            {formatTime(createdAt)}
          </time>
          {sending && <span className={styles.sending}>送信中…</span>}
        </div>
        {body === null ? (
          <p className={styles.deleted}>この投稿は削除されました</p>
        ) : (
          <p
            data-testid="post-body"
            className={sending ? `${styles.body} ${styles.pale}` : styles.body}
          >
            {body}
          </p>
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
    </article>
  )
}
