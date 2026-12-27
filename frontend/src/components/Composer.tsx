import { useState, type RefObject } from 'react'
import { loadDraft, saveDraft, type DraftPlace } from '../lib/drafts'
import { bodyError } from '../lib/postBody'
import { BodyField, BodyRest } from './BodyField'
import styles from './Composer.module.css'

/** 入力欄（docs/screens.md 3.3）。Enter で送り、Shift + Enter で改行する。書きかけは、場所ごとに残す（F-42） */
export function Composer({
  place,
  label,
  inputRef,
  onSend,
}: {
  place: DraftPlace
  /** 入力欄の名前 */
  label: string
  inputRef: RefObject<HTMLTextAreaElement | null>
  onSend: (body: string) => void
}) {
  const [body, setBody] = useState(() => loadDraft(place))
  const canSend = bodyError(body) === null

  function change(value: string) {
    setBody(value)
    saveDraft(place, value)
  }

  function send() {
    if (canSend) {
      onSend(body)
      change('')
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
          label={label}
          value={body}
          onChange={change}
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
