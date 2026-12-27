import { useRef, type ReactNode } from 'react'
import { useSearchParams } from 'react-router'
import styles from './ConversationView.module.css'
import { PostPane, type PostPaneProps } from './PostPane'
import { ThreadPanel } from './ThreadPanel'

/** `?thread=` の値。数でなければ null */
function threadId(value: string | null) {
  const id = Number(value)
  return Number.isSafeInteger(id) && id > 0 ? id : null
}

/**
 * 1つの会話の画面（docs/screens.md S-20）。左に見出しと本体、右にスレッド。会話を替えるときは、key で作り直す。
 * 開いているスレッドは URL の `?thread=` で決める（再読み込みや、ブラウザの「戻る」でも同じ表示になる）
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
  const rootId = threadId(params.get('thread'))
  /** スレッドを開いたボタン。閉じたら戻る */
  const opener = useRef<Element | null>(null)

  const show = (id: number | null) =>
    setParams((current) => {
      const next = new URLSearchParams(current)
      if (id === null) {
        next.delete('thread')
      } else {
        next.set('thread', String(id))
      }
      return next
    })

  return (
    <div className={styles.split} data-thread={rootId === null ? 'closed' : 'open'}>
      <div className={styles.main}>
        {header}
        <PostPane
          {...pane}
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
          key={rootId}
          rootId={rootId}
          opener={opener}
          onClose={() => show(null)}
        />
      )}
    </div>
  )
}
