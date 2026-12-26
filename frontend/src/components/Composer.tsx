import { useState, type RefObject } from 'react'
import { bodyError } from '../lib/postBody'
import { BodyField, BodyRest } from './BodyField'
import styles from './Composer.module.css'

/** 入力欄（docs/screens.md 3.3）。Enter で送り、Shift + Enter で改行する */
export function Composer({
  inputRef,
  onSend,
}: {
  inputRef: RefObject<HTMLTextAreaElement | null>
  onSend: (body: string) => void
}) {
  const [body, setBody] = useState('')
  const canSend = bodyError(body) === null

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
        <BodyField
          inputRef={inputRef}
          label="メッセージを入力"
          value={body}
          onChange={setBody}
          onEnter={send}
        />
        <button type="submit" className="button button-primary" disabled={!canSend}>
          送信
        </button>
      </div>
      <BodyRest body={body} />
    </form>
  )
}
