import { useMutation } from '@tanstack/react-query'
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type RefObject,
} from 'react'
import {
  deletePost,
  getChanges,
  getPosts,
  type Post,
  type Users,
  type UserSummary,
} from '../lib/api/client'
import { useMe } from '../lib/auth'
import { createConversation } from '../lib/conversation'
import type { DraftPlace } from '../lib/drafts'
import { errorMessage, postErrorMessage } from '../lib/messages'
import { useOutbox } from '../lib/outbox'
import { useRealtime } from '../lib/realtime/context'
import type { PostChanged } from '../lib/realtime/posts'
import { ConfirmDialog } from './ConfirmDialog'
import { Composer } from './Composer'
import styles from './ConversationView.module.css'
import { PersonDialog, type Person } from './PersonDialog'
import { PostList } from './PostList'

/**
 * 1つの会話の、投稿の一覧と入力欄（docs/screens.md S-20）。会話を替えるときは、key で作り直す。
 * 投稿は開くたびに取り直し、開いている間は届いた知らせで直す（docs/api.md 5章）
 */
export function ConversationView({
  kind,
  conversationId,
  workspaceId,
  intro,
  isOwner,
  heading,
  closed = null,
  onSendFailed = () => {},
}: {
  /** チャンネルか DM か */
  kind: DraftPlace['kind']
  conversationId: number
  workspaceId: number
  /** 最初の投稿の上に出す、始まりの文 */
  intro: string
  /** 他人の投稿も消せるか（F-41）。DM では、オーナーでも消せない */
  isOwner: boolean
  /** 画面の見出し。投稿を消したあとにフォーカスを移す */
  heading: RefObject<HTMLElement | null>
  /** 書けない理由。書けるなら null */
  closed?: string | null
  onSendFailed?: (error: Error) => void
}) {
  const me = useMe().data
  const [conversation] = useState(() =>
    createConversation(
      (before) => getPosts(conversationId, before),
      (since) => getChanges(conversationId, since),
    ),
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
      } else if (event.type === 'user.changed') {
        const { userId, user } = event.data as { userId: number; user: UserSummary }
        conversation.changeUser(userId, user)
      }
    },
    onCatchUp: conversation.catchUp,
  })
  // 自分の操作の応答も、届いた知らせと同じに扱う。切れていても、自分の画面には出る
  const applyResult = ({ post, users }: { post: Post; users: Users }) =>
    conversation.receive({ conversationId, changeSeq: post.changeSeq, post, users })
  const outbox = useOutbox(conversationId, applyResult, onSendFailed)
  const input = useRef<HTMLTextAreaElement>(null)
  // 自分が送るたびに増やす。上を見ていても、下へ移るため
  const [sends, setSends] = useState(0)
  const focusInput = useCallback(() => input.current?.focus(), [])

  /** 紹介（D-08）を開いている人 */
  const [person, setPerson] = useState<Person | null>(null)
  /** 削除を確かめている投稿 */
  const [deleting, setDeleting] = useState<Post | null>(null)
  const remove = useMutation({
    mutationFn: (post: Post) => deletePost(post.id),
    networkMode: 'always',
    onSuccess: (result) => {
      applyResult(result)
      setDeleting(null)
    },
  })
  // 確認を閉じたあと、開いたボタンが投稿と一緒に消えていれば、見出しへ移す（docs/screens.md 3.6）
  const isConfirming = deleting !== null
  useEffect(
    () => () => {
      if (isConfirming && document.activeElement === document.body) {
        heading.current?.focus()
      }
    },
    [isConfirming, heading],
  )

  const { window } = state
  const appliedSeq = window?.appliedSeq ?? 0
  return (
    <div className={styles.conversation}>
      {window !== null && me ? (
        <PostList
          intro={intro}
          me={me}
          window={window}
          unsent={outbox.unsent(window.posts, me.id)}
          sends={sends}
          loadingBefore={state.loadingBefore}
          beforeFailed={state.beforeError !== null}
          onLoadBefore={conversation.loadBefore}
          onResend={(id) => {
            outbox.resend(id)
            setSends((n) => n + 1)
            focusInput()
          }}
          onCancel={(id) => {
            outbox.cancel(id)
            focusInput()
          }}
          isOwner={isOwner}
          onEdited={applyResult}
          onEditorGone={focusInput}
          onOpenPerson={setPerson}
          onDelete={(post) => {
            remove.reset()
            setDeleting(post)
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
      {closed === null && me ? (
        <Composer
          place={{ userId: me.id, workspaceId, kind, conversationId }}
          inputRef={input}
          onSend={(body) => {
            outbox.send(body, appliedSeq)
            setSends((n) => n + 1)
          }}
        />
      ) : (
        <p className={styles.closed}>{closed}</p>
      )}
      {person && (
        <PersonDialog workspaceId={workspaceId} person={person} onClose={() => setPerson(null)} />
      )}
      {deleting && (
        <ConfirmDialog
          title="投稿を削除"
          actionLabel="削除する"
          pendingLabel="削除しています…"
          danger
          pending={remove.isPending}
          error={remove.error ? postErrorMessage(remove.error) : ''}
          onConfirm={() => remove.mutate(deleting)}
          onClose={() => setDeleting(null)}
        >
          <p>この投稿を削除します。元に戻せません。</p>
          <blockquote className={styles.quote}>{deleting.body}</blockquote>
        </ConfirmDialog>
      )}
    </div>
  )
}
