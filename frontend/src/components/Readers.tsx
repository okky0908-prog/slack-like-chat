import { useQuery } from '@tanstack/react-query'
import { useRef } from 'react'
import { getReaders, type Post } from '../lib/api/client'
import { errorMessage } from '../lib/messages'
import { Dialog } from './Dialog'
import dialogStyles from './Dialog.module.css'
import { PeopleList } from './Reactions'
import styles from './Readers.module.css'

/** 自分の投稿の「既読」（F-62）。DM の本体は相手が1人なので、数も一覧も出さない。数が変わるたびに読み上げない */
export function Readers({
  post,
  isDm,
  count,
  onOpen,
}: {
  post: Post
  isDm: boolean
  count: number
  onOpen: () => void
}) {
  if (count === 0) {
    return null
  }
  return (
    <span className={styles.readers} aria-live="off">
      {isDm && post.parentId === null ? (
        '既読'
      ) : (
        <button type="button" className="link-button" onClick={onOpen}>
          既読 {count}
        </button>
      )}
    </span>
  )
}

/** D-07 人の一覧（docs/screens.md 2章）。投稿を読んだ人 */
export function ReadersDialog({
  postId,
  onCount,
  onClose,
}: {
  postId: number
  /** 一覧を取った。出している数を、この人数に合わせる */
  onCount: (count: number) => void
  onClose: () => void
}) {
  const close = useRef<HTMLButtonElement>(null)
  const readers = useQuery({
    queryKey: ['readers', postId],
    queryFn: async () => {
      const found = await getReaders(postId)
      onCount(found.userIds.length)
      return found
    },
    // 開くたびに取り直す
    gcTime: 0,
  })
  return (
    <Dialog title="既読の人" onClose={onClose} initialFocus={close}>
      {readers.data ? (
        <PeopleList label="既読の人" {...readers.data} />
      ) : (
        <p role={readers.isError ? 'alert' : undefined}>
          {readers.isError ? errorMessage(readers.error) : '読み込み中…'}
        </p>
      )}
      <div className={dialogStyles.actions}>
        <button ref={close} type="button" className="button" onClick={onClose}>
          閉じる
        </button>
      </div>
    </Dialog>
  )
}
