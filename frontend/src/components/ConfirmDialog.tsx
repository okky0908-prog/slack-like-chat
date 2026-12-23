import { useRef, type ReactNode, type RefObject } from 'react'
import formStyles from './AuthLayout.module.css'
import { Dialog } from './Dialog'
import dialogStyles from './Dialog.module.css'

/**
 * D-05 確認（docs/screens.md 4章）。何が起きるかと、戻せるかどうかを文で示し、ボタンには「はい」ではなく動作を書く。
 * 初めのフォーカスは「やめる」に置く（Enter を押しただけで、元に戻せない操作をしないように）。
 * 送るのは呼ぶ側（useMutation）で、送っている途中か・失敗の理由を受け取って出す
 */
export function ConfirmDialog({
  title,
  children,
  actionLabel,
  pendingLabel,
  danger = false,
  pending,
  error,
  onConfirm,
  onClose,
  returnFocus,
}: {
  title: string
  /** 何が起きるか */
  children: ReactNode
  /** 動作のボタンの文字（「削除する」など） */
  actionLabel: string
  /** 送っている途中のボタンの文字 */
  pendingLabel: string
  /** 元に戻せない操作。ボタンを赤くする */
  danger?: boolean
  pending: boolean
  /** 失敗の理由。なければ空 */
  error: string
  onConfirm: () => void
  onClose: () => void
  /** 閉じたときにフォーカスを戻す先。開いたボタンが、操作のあとに消えるときに渡す */
  returnFocus?: RefObject<HTMLElement | null>
}) {
  const cancel = useRef<HTMLButtonElement>(null)
  return (
    <Dialog title={title} onClose={onClose} returnFocus={returnFocus} initialFocus={cancel}>
      {children}
      {error && (
        <p className={formStyles.error} role="alert">
          {error}
        </p>
      )}
      <div className={dialogStyles.actions}>
        <button ref={cancel} type="button" className="button" onClick={onClose}>
          やめる
        </button>
        <button
          type="button"
          className={danger ? 'button button-danger' : 'button button-primary'}
          disabled={pending}
          onClick={onConfirm}
        >
          {pending ? pendingLabel : actionLabel}
        </button>
      </div>
    </Dialog>
  )
}
