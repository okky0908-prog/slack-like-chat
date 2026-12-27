import { useMutation } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { editPost, type PostResult } from '../lib/api/client'
import { postErrorMessage } from '../lib/messages'
import { bodyError } from '../lib/postBody'
import { BodyField, BodyRest } from './BodyField'
import styles from './PostEditor.module.css'

/** 投稿の場所に出す、編集の欄（docs/screens.md 3.2）。失敗しても、書いたものは残す */
export function PostEditor({
  postId,
  body,
  hasAttachments,
  onSaved,
  onClose,
}: {
  postId: number
  /** 編集を始めたときの本文 */
  body: string
  /** 添付があれば、本文を空にできる */
  hasAttachments: boolean
  onSaved: (result: PostResult) => void
  onClose: () => void
}) {
  const [draft, setDraft] = useState(body)
  const input = useRef<HTMLTextAreaElement>(null)
  const save = useMutation({
    mutationFn: () => editPost(postId, draft),
    // 切れているときは待たずに失敗にする
    networkMode: 'always',
    onSuccess: (result) => {
      onSaved(result)
      onClose()
    },
  })
  const canSave = bodyError(draft, hasAttachments) === null && !save.isPending

  useEffect(() => {
    const field = input.current!
    field.focus()
    field.setSelectionRange(field.value.length, field.value.length)
  }, [])

  function submit() {
    if (draft === body) {
      onClose()
    } else if (canSave) {
      save.mutate()
    }
  }

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        submit()
      }}
    >
      <div className={styles.box}>
        <BodyField
          inputRef={input}
          label="メッセージを編集"
          value={draft}
          onChange={setDraft}
          onEnter={submit}
          onEscape={onClose}
          inlineCandidates
        />
      </div>
      <BodyRest body={draft} />
      {save.error && (
        <p role="alert" className={styles.error}>
          {postErrorMessage(save.error)}
        </p>
      )}
      <div className={styles.actions}>
        <button type="submit" className="button button-primary" disabled={!canSave}>
          {save.isPending ? '保存中…' : '保存'}
        </button>
        <button type="button" className="button" onClick={onClose}>
          やめる
        </button>
      </div>
    </form>
  )
}
