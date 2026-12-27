import { useEffect, useRef, type KeyboardEvent, type RefObject } from 'react'
import { isConverting } from '../lib/keyboard'
import { PostPane, type PostPaneProps } from './PostPane'
import styles from './ThreadPanel.module.css'

/**
 * スレッド（docs/screens.md S-20、F-33）。元の投稿と返信を出す。スレッドを替えるときは、key で作り直す。
 * 閉じるボタンか、中での Esc で閉じ、開いたボタンへフォーカスを戻す
 */
export function ThreadPanel({
  rootId,
  opener,
  onClose,
  heading: mainHeading,
  ...pane
}: PostPaneProps & {
  /** 元の投稿の ID */
  rootId: number
  opener: RefObject<Element | null>
  onClose: () => void
}) {
  const heading = useRef<HTMLHeadingElement>(null)

  useEffect(
    () => () => {
      // 閉じる前に、ほかの場所へフォーカスを移していたら動かさない
      if (document.activeElement === document.body) {
        const back = opener.current
        ;(back instanceof HTMLElement && back.isConnected ? back : mainHeading.current)?.focus({
          // 本体の見ていた位置を動かさない（AC-F39-4）
          preventScroll: true,
        })
      }
    },
    [opener, mainHeading],
  )

  const closeOnEscape = (event: KeyboardEvent) => {
    // 確認のダイアログの Esc は、ダイアログだけを閉じる
    const isInDialog = event.target instanceof Element && event.target.closest('dialog') !== null
    if (event.key === 'Escape' && !isConverting(event) && !isInDialog) {
      onClose()
    }
  }

  return (
    // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- 中の部品のキーが上がってくるのを受けるだけ
    <section className={styles.thread} aria-label="スレッド" onKeyDown={closeOnEscape}>
      <header className={styles.head}>
        <h2 ref={heading} tabIndex={-1}>
          スレッド
        </h2>
        <button
          type="button"
          className={styles.close}
          aria-label="スレッドを閉じる"
          onClick={onClose}
        >
          ✕
        </button>
      </header>
      <PostPane {...pane} rootId={rootId} heading={heading} />
    </section>
  )
}
