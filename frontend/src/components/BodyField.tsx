import { useLayoutEffect, type KeyboardEvent, type RefObject } from 'react'
import { BODY_MAX, bodyLength } from '../lib/postBody'
import styles from './BodyField.module.css'

/** 残りがこの文字数を切ったら、数を出す（docs/screens.md 3.3） */
const SHOW_REST_BELOW = 200

/**
 * 日本語の変換のためのキーか（AC-F30-3）。Safari は、変換が終わった知らせのあとに Enter を送ってくるので、
 * isComposing では見分けられない。そのときの keyCode は 229 になる
 */
function isConverting(event: KeyboardEvent) {
  return event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229
}

/** 投稿の本文を書く欄。投稿と編集で使う。Enter で決め、Shift + Enter で改行する */
export function BodyField({
  inputRef,
  label,
  value,
  onChange,
  onEnter,
  onEscape,
}: {
  inputRef: RefObject<HTMLTextAreaElement | null>
  label: string
  value: string
  onChange: (value: string) => void
  onEnter: () => void
  onEscape?: () => void
}) {
  // 中身に合わせて高さを伸ばす。上限は CSS の max-height
  useLayoutEffect(() => {
    const input = inputRef.current!
    input.style.height = 'auto'
    input.style.height = `${input.scrollHeight}px`
  })
  return (
    <textarea
      ref={inputRef}
      className={styles.field}
      rows={1}
      aria-label={label}
      placeholder={label}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      onKeyDown={(event) => {
        if (isConverting(event)) {
          return
        }
        if (event.key === 'Enter' && !event.shiftKey) {
          event.preventDefault()
          onEnter()
        } else if (event.key === 'Escape') {
          onEscape?.()
        }
      }}
    />
  )
}

/** 残りの文字数。余裕があれば何も出さない */
export function BodyRest({ body }: { body: string }) {
  const rest = BODY_MAX - bodyLength(body)
  return (
    <p className={rest < 0 ? `${styles.rest} ${styles.over}` : styles.rest} aria-live="polite">
      {rest < 0 ? `${-rest}文字多すぎます` : rest < SHOW_REST_BELOW && `残り${rest}文字`}
    </p>
  )
}
