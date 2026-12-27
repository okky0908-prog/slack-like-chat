import { useRef, useState, type RefObject } from 'react'
import type { Attachment } from '../lib/api/client'
import { ACCEPT } from '../lib/attachments'
import { loadDraft, saveDraft, type DraftPlace } from '../lib/drafts'
import { bodyError } from '../lib/postBody'
import type { Uploads } from '../lib/uploads'
import { BodyField, BodyRest } from './BodyField'
import styles from './Composer.module.css'
import { UploadList } from './UploadList'

/** 入力欄（docs/screens.md 3.3）。Enter で送り、Shift + Enter で改行する。書きかけは、場所ごとに残す（F-42） */
export function Composer({
  place,
  label,
  inputRef,
  uploads,
  onSend,
  onTyping,
}: {
  place: DraftPlace
  /** 入力欄の名前 */
  label: string
  inputRef: RefObject<HTMLTextAreaElement | null>
  uploads: Uploads
  onSend: (body: string, attachments: Attachment[]) => void
  /** 文字を打った（空にしたときは呼ばない） */
  onTyping: () => void
}) {
  const [body, setBody] = useState(() => loadDraft(place))
  const picker = useRef<HTMLInputElement>(null)
  const { attachments, isBlocked } = uploads
  const canSend = !isBlocked && bodyError(body, attachments.length > 0) === null

  function change(value: string) {
    setBody(value)
    saveDraft(place, value)
  }

  function send() {
    if (canSend) {
      onSend(body, attachments)
      change('')
      uploads.clear()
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
      <UploadList uploads={uploads} onRemoved={() => inputRef.current?.focus()} />
      <div className={styles.row}>
        <input
          ref={picker}
          type="file"
          hidden
          multiple
          accept={ACCEPT}
          aria-label="ファイルを選ぶ"
          onChange={(event) => {
            const files = Array.from(event.target.files ?? [])
            // 同じファイルを、もう一度選べるように
            event.target.value = ''
            uploads.add(files)
            inputRef.current?.focus()
          }}
        />
        <button
          type="button"
          className={styles.attach}
          aria-label="ファイルを付ける"
          title="ファイルを付ける"
          onClick={() => picker.current?.click()}
        >
          <span aria-hidden="true">📎</span>
        </button>
        <BodyField
          inputRef={inputRef}
          label={label}
          value={body}
          onChange={(value) => {
            change(value)
            if (value !== '') {
              onTyping()
            }
          }}
          onEnter={send}
          onPasteFiles={uploads.add}
        />
        <button type="submit" className="button button-primary" disabled={!canSend}>
          送信
        </button>
      </div>
      <BodyRest body={body} />
    </form>
  )
}
