import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { getPosts } from '../lib/api/client'
import { useMe } from '../lib/auth'
import { createConversation } from '../lib/conversation'
import { errorMessage } from '../lib/messages'
import { useOutbox } from '../lib/outbox'
import { useRealtime } from '../lib/realtime/context'
import type { PostChanged } from '../lib/realtime/posts'
import { Composer } from './Composer'
import styles from './ConversationView.module.css'
import { PostList } from './PostList'

/**
 * 1つの会話の、投稿の一覧と入力欄（docs/screens.md S-20）。会話を替えるときは、key で作り直す。
 * 投稿は開くたびに取り直し、開いている間は届いた知らせで直す（docs/api.md 5章）
 */
export function ConversationView({
  conversationId,
  label,
}: {
  conversationId: number
  /** 会話の名前（`# general`） */
  label: string
}) {
  const me = useMe().data
  const [conversation] = useState(() =>
    createConversation((before) => getPosts(conversationId, before)),
  )
  const state = useSyncExternalStore(conversation.subscribe, conversation.getState)
  useEffect(() => conversation.load(), [conversation])
  useRealtime({
    onEvent: (event) => {
      if (event.type === 'post.changed') {
        const change = event.data as PostChanged
        if (change.conversationId === conversationId) {
          conversation.receive(change)
        }
      }
    },
    onCatchUp: conversation.catchUp,
  })
  const outbox = useOutbox(conversationId, ({ post, users }) =>
    conversation.receive({ conversationId, changeSeq: post.changeSeq, post, users }),
  )
  const input = useRef<HTMLTextAreaElement>(null)
  // 自分が送るたびに増やす。上を見ていても、下へ移るため
  const [sends, setSends] = useState(0)
  const focusInput = useCallback(() => input.current?.focus(), [])

  const { window } = state
  const appliedSeq = window?.appliedSeq ?? 0
  return (
    <div className={styles.conversation}>
      {window !== null && me ? (
        <PostList
          label={label}
          me={me}
          window={window}
          unsent={outbox.unsent(window.posts, me.id)}
          sends={sends}
          loadingBefore={state.loadingBefore}
          beforeFailed={state.beforeError !== null}
          onLoadBefore={conversation.loadBefore}
          onResend={(id) => {
            outbox.resend(id, appliedSeq)
            setSends((n) => n + 1)
            focusInput()
          }}
          onCancel={(id) => {
            outbox.cancel(id)
            focusInput()
          }}
        />
      ) : (
        <div className={styles.state}>
          {state.error === null ? (
            <p className={styles.muted}>読み込み中…</p>
          ) : (
            <>
              <p role="alert">{errorMessage(state.error)}</p>
              <div>
                <button type="button" className="button" onClick={conversation.load}>
                  もう一度試す
                </button>
              </div>
            </>
          )}
        </div>
      )}
      <Composer
        inputRef={input}
        onSend={(body) => {
          outbox.send(body, appliedSeq)
          setSends((n) => n + 1)
        }}
      />
    </div>
  )
}
