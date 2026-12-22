import { useEffect, useId, useRef, type ReactNode } from 'react'
import styles from './Dialog.module.css'

/**
 * 画面の上に重ねて出すもの（D-xx）。描いている間だけ開く。
 * ブラウザの <dialog> の showModal を使うので、フォーカスは中に閉じ込められ、Esc で閉じる（docs/screens.md 3.6）。
 * 閉じたら、開く前にフォーカスのあった場所（開いたボタン）へフォーカスを戻す
 */
export function Dialog({
  title,
  onClose,
  children,
}: {
  title: string
  /** Esc で閉じたとき。呼ぶ側は、描くのをやめる */
  onClose: () => void
  children: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  useEffect(() => {
    const dialog = ref.current
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    dialog?.showModal()
    return () => {
      dialog?.close()
      opener?.focus()
    }
  }, [])
  return (
    <dialog
      ref={ref}
      className={styles.dialog}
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
