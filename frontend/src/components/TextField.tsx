import { forwardRef, useId, useState, type InputHTMLAttributes } from 'react'
import styles from './AuthLayout.module.css'

interface Props extends Omit<InputHTMLAttributes<HTMLInputElement>, 'id'> {
  label: string
  /** 入力の前から出しておく説明 */
  hint?: string
  /** この項目の違反の文言。あれば aria-invalid にし、読み上げの説明に加える */
  error?: string
  /** この項目の説明に、フォーム全体のエラー（ログインの失敗など）の id も加える */
  describedBy?: string
  /** パスワードの表示と非表示を切り替えるボタンを付ける（docs/screens.md S-01・S-02） */
  revealable?: boolean
}

/** ラベル・説明・違反の文言つきの入力欄。説明と違反は aria-describedby で読み上げる */
export const TextField = forwardRef<HTMLInputElement, Props>(function TextField(
  { label, hint, error, describedBy, revealable = false, type = 'text', ...input },
  ref,
) {
  const id = useId()
  const [revealed, setRevealed] = useState(false)
  const hintId = `${id}-hint`
  const errorId = `${id}-error`
  const described = [hint && hintId, error && errorId, describedBy].filter(Boolean).join(' ')
  return (
    <div className={styles.field}>
      <div className={styles.labelRow}>
        <label htmlFor={id}>{label}</label>
        {revealable && (
          <button
            type="button"
            className="link-button"
            aria-label={`${label}を表示`}
            aria-pressed={revealed}
            onClick={() => setRevealed((value) => !value)}
          >
            {revealed ? '隠す' : '表示'}
          </button>
        )}
      </div>
      <input
        ref={ref}
        id={id}
        type={revealable && revealed ? 'text' : type}
        aria-invalid={error ? true : undefined}
        aria-describedby={described || undefined}
        {...input}
      />
      {hint && (
        <p id={hintId} className={styles.hint}>
          {hint}
        </p>
      )}
      {error && (
        <p id={errorId} className={styles.error}>
          {error}
        </p>
      )}
    </div>
  )
})
