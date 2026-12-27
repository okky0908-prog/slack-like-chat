import { useEffect, useId, useRef, type ReactNode, type RefObject } from 'react'
import styles from './Dialog.module.css'

/**
 * 画面の上に重ねて出すもの（D-xx）。描いている間だけ開く。
 * ブラウザの <dialog> の showModal を使うので、フォーカスは中に閉じ込められ、Esc で閉じる（docs/screens.md 3.6）。
 * 閉じたら、開く前にフォーカスのあった場所（開いたボタン）へフォーカスを戻す。開いたボタンが開くと同時に消えるときは、returnFocus に戻す
 */
export function Dialog({
  title,
  onClose,
  returnFocus,
  initialFocus,
  wide = false,
  children,
}: {
  title: string
  /** Esc で閉じたとき。呼ぶ側は、描くのをやめる */
  onClose: () => void
  /** フォーカスを戻す先。なければ、開く前にフォーカスのあった場所 */
  returnFocus?: RefObject<HTMLElement | null>
  /** 開いたときにフォーカスを置く先。なければ、ブラウザが中の最初の操作できるものに置く */
  initialFocus?: RefObject<HTMLElement | null>
  /** 画面の幅いっぱいまで広げる（画像を見るとき） */
  wide?: boolean
  children: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  useEffect(() => {
    const dialog = ref.current
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    // 戻し先は開いたときに決める（切替のボタンのように、閉じるときも残っているもの）
    const target = returnFocus?.current ?? opener
    dialog?.showModal()
    initialFocus?.current?.focus()
    return () => {
      dialog?.close()
      target?.focus()
    }
  }, [returnFocus, initialFocus])
  return (
    <dialog
      ref={ref}
      className={wide ? `${styles.dialog} ${styles.wide}` : styles.dialog}
      aria-labelledby={titleId}
      onCancel={(event) => {
        // ブラウザに閉じさせず、呼ぶ側が描くのをやめて閉じる（開いている状態を、画面の状態と食い違わせない）
        event.preventDefault()
        onClose()
      }}
    >
      <h2 id={titleId}>{title}</h2>
      {children}
    </dialog>
  )
}
