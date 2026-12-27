import { useEffect, useRef, type ReactNode } from 'react'
import { useSearchParams } from 'react-router'
import { postErrorMessage } from '../lib/messages'
import { idParam, usePostTarget } from '../lib/postTarget'
import styles from './ConversationView.module.css'
import { PostPane, type PostPaneProps } from './PostPane'
import { ThreadPanel } from './ThreadPanel'

/**
 * 1つの会話の画面（docs/screens.md S-20）。左に見出しと本体、右にスレッド。会話を替えるときは、key で作り直す。
 * 開いているスレッドは URL の `?thread=`、初めに出す投稿は `?post=` で決める（再読み込みや、ブラウザの「戻る」でも同じ表示になる）
 */
export function ConversationView({
  header,
  intro,
  ...pane
}: PostPaneProps & {
  header: ReactNode
  /** 最初の投稿の上に出す、始まりの文 */
  intro: string
}) {
  const [params, setParams] = useSearchParams()
  const rootId = idParam(params.get('thread'))
  const target = usePostTarget(pane.conversationId, idParam(params.get('post')))
  /** 目立たせる投稿が返信なら、その元の投稿 */
  const targetRootId = target.post?.parentId ?? null
  /** スレッドを開いたボタン。閉じたら戻る */
  const opener = useRef<Element | null>(null)

  const show = (id: number | null) =>
    setParams((current) => {
      const next = new URLSearchParams(current)
      if (targetRootId !== null) {
        // 残すと、閉じたスレッドが開き直す
        next.delete('post')
      }
      if (id === null) {
        next.delete('thread')
      } else {
        next.set('thread', String(id))
      }
      return next
    })

  // 返信の `?post=` だけで開かれたら、スレッドを開く
  const mustOpen = targetRootId !== null && targetRootId !== rootId
  useEffect(() => {
    if (mustOpen) {
      setParams(
        (current) => {
          const next = new URLSearchParams(current)
          next.set('thread', String(targetRootId))
          return next
        },
        { replace: true },
      )
    }
  }, [mustOpen, targetRootId, setParams])

  // どこを出すかが決まるまで待つ。最新を出してから移ると、位置が飛ぶ
  if (target.pending) {
    return (
      <div className={styles.split}>
        <div className={styles.main}>
          {header}
          <p className={styles.notice}>読み込み中…</p>
        </div>
      </div>
    )
  }
  const mainTarget = targetRootId === null ? target.post : null
  const threadTarget = rootId === targetRootId ? target.post : null
  return (
    <div className={styles.split} data-thread={rootId === null ? 'closed' : 'open'}>
      <div className={styles.main}>
        {header}
        {target.error && (
          <p role="alert" className={styles.notice}>
            {postErrorMessage(target.error)}
          </p>
        )}
        <PostPane
          {...pane}
          key={mainTarget?.id}
          target={mainTarget}
          intro={intro}
          onOpenThread={(id) => {
            opener.current = document.activeElement
            show(id)
          }}
        />
      </div>
      {rootId !== null && (
        <ThreadPanel
          {...pane}
          key={`${rootId} ${threadTarget?.id}`}
          target={threadTarget}
          rootId={rootId}
          opener={opener}
          onClose={() => show(null)}
        />
      )}
    </div>
  )
}
