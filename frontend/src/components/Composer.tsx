import { useLayoutEffect, useState, type KeyboardEvent, type RefObject } from 'react'
import { BODY_MAX, bodyError, bodyLength } from '../lib/postBody'
import styles from './Composer.module.css'

/** 残りがこの文字数を切ったら、数を出す（docs/screens.md 3.3） */
const SHOW_REST_BELOW = 200

/**
 * 日本語の変換を決める Enter か（AC-F30-3）。Safari は、変換が終わった知らせのあとに Enter を送ってくるので、
 * isComposing では見分けられない。そのときの keyCode は 229 になる
 */
function isConverting(event: KeyboardEvent) {
  return event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229
}

/** 入力欄（docs/screens.md 3.3）。Enter で送り、Shift + Enter で改行する */
export function Composer({
  inputRef,
  onSend,
}: {
  inputRef: RefObject<HTMLTextAreaElement | null>
  onSend: (body: string) => void
}) {
  const [body, setBody] = useState('')
  const rest = BODY_MAX - bodyLength(body)
  const canSend = bodyError(body) === null

  // 中身に合わせて高さを伸ばす。上限は CSS の max-height
  useLayoutEffect(() => {
    const input = inputRef.current!
    input.style.height = 'auto'
    input.style.height = `${input.scrollHeight}px`
  })

  function send() {
    if (canSend) {
      onSend(body)
      setBody('')
    }
    inputRef.current?.focus()
  }

  return (
    <form
      className={styles.composer}
      onSubmit={(event) => {
        event.preventDefault()
        send()
      }}
    >
      <div className={styles.row}>
        <textarea
          ref={inputRef}
          rows={1}
          aria-label="メッセージを入力"
          placeholder="メッセージを入力"
          value={body}
          onChange={(event) => setBody(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey && !isConverting(event)) {
              event.preventDefault()
              send()
            }
          }}
        />
        <button type="submit" className="button button-primary" disabled={!canSend}>
          送信
        </button>
      </div>
      <p className={rest < 0 ? `${styles.rest} ${styles.over}` : styles.rest} aria-live="polite">
        {rest < 0 ? `${-rest}文字多すぎます` : rest < SHOW_REST_BELOW && `残り${rest}文字`}
      </p>
    </form>
  )
}
