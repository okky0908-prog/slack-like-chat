import { useEffect, useId, useRef, useState, type ReactNode, type RefObject } from 'react'
import styles from './MenuButton.module.css'

/**
 * 押すと開くメニュー（ワークスペースの切替・自分のメニュー）。開くと一覧を出し、Esc か外を押すと閉じる。
 * Esc で閉じたときは、ボタンへフォーカスを戻す（docs/screens.md 3.6）
 */
export function MenuButton({
  label,
  className,
  listLabel,
  placement = 'below',
  buttonRef,
  children,
}: {
  /** ボタンの中身（見える文と、読み上げだけの説明） */
  label: ReactNode
  className: string
  /** 一覧の名前（読み上げ） */
  listLabel: string
  /** 一覧を出す向き。画面の下の端にあるボタンは above */
  placement?: 'below' | 'above'
  /** ボタンの参照。メニューから開いたダイアログを閉じたときに、ここへフォーカスを戻すため */
  buttonRef?: RefObject<HTMLButtonElement | null>
  /** 一覧の中身。close を呼ぶと閉じる */
  children: (close: () => void) => ReactNode
}) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const ownButton = useRef<HTMLButtonElement>(null)
  const button = buttonRef ?? ownButton
  const listId = useId()
  useEffect(() => {
    if (!open) {
      return
    }
    const closeOutside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) {
        setOpen(false)
      }
    }
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false)
        button.current?.focus()
      }
    }
    document.addEventListener('pointerdown', closeOutside)
    document.addEventListener('keydown', closeOnEscape)
    return () => {
      document.removeEventListener('pointerdown', closeOutside)
      document.removeEventListener('keydown', closeOnEscape)
    }
  }, [open, button])
  return (
    <div ref={root} className={styles.root}>
      <button
        ref={button}
        type="button"
        className={className}
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        onClick={() => setOpen((value) => !value)}
      >
        {label}
      </button>
      {open && (
        <ul
          id={listId}
          className={placement === 'above' ? `${styles.list} ${styles.above}` : styles.list}
          aria-label={listLabel}
        >
          {children(() => setOpen(false))}
        </ul>
      )}
    </div>
  )
}
