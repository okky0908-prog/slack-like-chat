import { useMutation, useQueryClient } from '@tanstack/react-query'
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type RefObject,
} from 'react'
import {
  ApiError,
  deletePost,
  getChanges,
  getPosts,
  getReplies,
  hasErrorCode,
  markActivityRead,
  markRead,
  markThreadRead,
  markUnreadFrom,
  type PageRange,
  type Post,
  type PostResult,
  type ReadCounts,
  type ReadState,
  type Sidebar,
  type UserSummary,
} from '../lib/api/client'
import { useMe } from '../lib/auth'
import { sidebarKey } from '../lib/channels'
import { createConversation } from '../lib/conversation'
import type { DraftPlace } from '../lib/drafts'
import {
  errorMessage,
  postErrorMessage,
  THREAD_CLOSED_MESSAGE,
  THREAD_GONE_MESSAGE,
} from '../lib/messages'
import { useOutbox } from '../lib/outbox'
import { createReader } from '../lib/reads'
import { applyRead, clearUnread, isEditedMention } from '../lib/unread'
import { useUploads } from '../lib/uploads'
import { useRealtime } from '../lib/realtime/context'
import type { PostChanged } from '../lib/realtime/posts'
import { useSendTyping, useTypingLabel } from '../lib/typing'
import { ConfirmDialog } from './ConfirmDialog'
import { Composer } from './Composer'
import styles from './PostPane.module.css'
import { ReadersDialog } from './Readers'
import { MentionContext } from './MentionContext'
import { PersonDialog, type Person } from './PersonDialog'
import { PostList } from './PostList'

export interface PostPaneProps {
  /** チャンネルか DM か */
  kind: DraftPlace['kind']
  conversationId: number
  workspaceId: number
  /** DM の相手。メンションの候補になる */
  partnerId?: number
  /** 他人の投稿も消せるか（F-41）。DM では、オーナーでも消せない */
  isOwner: boolean
  /** 見出し。投稿を消したあとにフォーカスを移す */
  heading: RefObject<HTMLElement | null>
  /** 初めに出して、目立たせる投稿。なければ最新を出す */
  target?: Post | null
  /** 書けない理由。書けるなら null */
  closed?: string | null
  onSendFailed?: (error: Error) => void
}

interface ReadCountsChanged {
  conversationId: number
  readCounts: ReadCounts
}

/** 元の投稿と返信。ほかの会話のものは、ないものとして扱う（URL の会話とスレッドが食い違っているとき） */
async function getThread(conversationId: number, rootId: number, range?: PageRange) {
  const page = await getReplies(rootId, range)
  if (page.root.conversationId !== conversationId) {
    throw new ApiError(404, 'NOT_FOUND')
  }
  return page
}

/**
 * 1つの会話の本体か、1つのスレッドの、投稿の一覧と入力欄（docs/screens.md S-20）。会話・スレッドを替えるときは、key で作り直す。
 * 投稿は開くたびに取り直し、開いている間は届いた知らせで直す（docs/api.md 5章）
 */
export function PostPane({
  kind,
  conversationId,
  workspaceId,
  partnerId,
  rootId,
  intro,
  isOwner,
  heading,
  closed = null,
  onSendFailed = () => {},
  target = null,
  onOpenThread,
}: PostPaneProps & {
  /** スレッドなら、元の投稿の ID */
  rootId?: number
  /** 本体の、最初の投稿の上に出す始まりの文 */
  intro?: string
  /** 本体で、スレッドを開く */
  onOpenThread?: (rootId: number) => void
}) {
  const me = useMe().data
  const [conversation] = useState(() =>
    createConversation(
      (range) =>
        rootId === undefined
          ? getPosts(conversationId, range)
          : getThread(conversationId, rootId, range),
      (since) => getChanges(conversationId, since),
      target?.seq,
    ),
  )
  const state = useSyncExternalStore(conversation.subscribe, conversation.getState)
  useEffect(() => conversation.load(), [conversation])
  // 読んだ位置を送る（F-52）。本体とスレッドは、別の位置を持つ
  const queryClient = useQueryClient()
  const [reader] = useState(() =>
    createReader((seq) =>
      rootId === undefined ? markRead(conversationId, seq) : markThreadRead(rootId, seq),
    ),
  )
  useEffect(() => reader.flush, [reader])
  const { readSeq } = state
  /** 1件ずつ既読にした、編集されたメンション */
  const [marked] = useState(() => new Set<string>())
  const onSeen = (seq: number, isEnd: boolean, visible: Post[]) => {
    if (reader.isPaused()) {
      return
    }
    reader.start(readSeq)
    reader.see(seq)
    for (const post of visible.filter((p) => isEditedMention(p, me?.id))) {
      const key = `${post.id} ${post.editedAt}`
      if (!marked.has(key)) {
        marked.add(key)
        // 失敗したら、次に確かめるときに送り直す
        markActivityRead(post.id).catch(() => marked.delete(key))
      }
    }
    if (isEnd && rootId === undefined) {
      queryClient.setQueryData<Sidebar>(
        sidebarKey(workspaceId),
        (sidebar) => sidebar && clearUnread(sidebar, conversationId),
      )
    }
  }
  const rewind = useMutation({
    mutationFn: async (post: Post) => {
      await reader.pause()
      return markUnreadFrom(conversationId, post.id)
    },
    networkMode: 'always',
    onSuccess: (read, post) => {
      conversation.setUnreadFrom(post.seq)
      // 切れていて知らせが届かなくても、自分の画面には出す
      const sidebar = queryClient.getQueryData<Sidebar>(sidebarKey(workspaceId))
      if (sidebar) {
        const counted = applyRead(sidebar, read)
        queryClient.setQueryData(sidebarKey(workspaceId), counted.sidebar)
        if (counted.stale) {
          void queryClient.invalidateQueries({ queryKey: sidebarKey(workspaceId) })
        }
      }
    },
    onError: () => reader.resume(),
  })
  useRealtime({
    onEvent: (event) => {
      if (event.type === 'post.changed') {
        const change = event.data as PostChanged
        if (change.conversationId === conversationId) {
          conversation.receive(change)
        }
      } else if (event.type === 'post.readCounts') {
        const { conversationId: id, readCounts } = event.data as ReadCountsChanged
        if (id === conversationId) {
          conversation.addReadCounts(readCounts)
        }
      } else if (event.type === 'read.changed') {
        // この画面か別の画面で「ここから未読にする」を選んだ
        const { conversationId: id, rewound } = event.data as ReadState
        if (id === conversationId && rewound && rootId === undefined) {
          void reader.pause()
        }
      } else if (event.type === 'user.changed') {
        const { userId, user } = event.data as { userId: number; user: UserSummary }
        conversation.changeUser(userId, user)
      }
    },
    onCatchUp: () => {
      conversation.catchUp()
      reader.retry()
    },
  })
  // 自分の操作の応答も、届いた知らせと同じに扱う。切れていても、自分の画面には出る
  const applyResult = ({ post, root, users }: PostResult) =>
    conversation.receive({ conversationId, changeSeq: post.changeSeq, post, root, users })
  const outbox = useOutbox(conversationId, rootId ?? null, applyResult, (error) => {
    if (hasErrorCode(error, 'THREAD_ROOT_DELETED')) {
      // 元の投稿が消えた知らせが、まだ届いていない
      conversation.catchUp()
    }
    onSendFailed(error)
  })
  const input = useRef<HTMLTextAreaElement>(null)
  const uploads = useUploads(conversationId)
  const place = { conversationId, rootPostId: rootId }
  const sendTyping = useSendTyping()
  const typing = useTypingLabel(place, me?.id)
  // 自分が送るたびに増やす。上を見ていても、下へ移るため
  const [sends, setSends] = useState(0)
  const focusInput = useCallback(() => input.current?.focus(), [])

  /** 紹介（D-08）を開いている人 */
  const [person, setPerson] = useState<Person | null>(null)
  /** 読んだ人の一覧（D-07）を開いている投稿 */
  const [readersOf, setReadersOf] = useState<number | null>(null)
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
  const users = window?.users
  const mentionContext = useMemo(
    () => ({
      conversationId,
      workspaceId,
      partnerId,
      meId: me?.id,
      users,
      onOpenPerson: setPerson,
    }),
    [conversationId, workspaceId, partnerId, me?.id, users],
  )
  const appliedSeq = window?.appliedSeq ?? 0
  const threadGone = rootId !== undefined && hasErrorCode(state.error, 'NOT_FOUND')
  const closedReason =
    closed ?? (window !== null && window.root?.deletedAt ? THREAD_CLOSED_MESSAGE : null)
  const canWrite = closedReason === null && !threadGone

  // スレッドは、開いたら入力欄へフォーカスを移す。開いている間に入力欄がなくなったら、見出しへ移す
  const wasOpened = useRef(false)
  useEffect(() => {
    if (rootId !== undefined) {
      if (!wasOpened.current || document.activeElement === document.body) {
        ;(input.current ?? heading.current)?.focus()
      }
      wasOpened.current = true
    }
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- canWrite は、入力欄がなくなったことを知るため
  }, [rootId, canWrite, heading])

  return (
    <MentionContext value={mentionContext}>
      {/* 会話のどこに置いても付けられる。書けないときも、ブラウザがファイルを開いて画面が移るのを防ぐ */}
      <div
        className={styles.conversation}
        onDragOver={(event) => event.preventDefault()}
        onDrop={(event) => {
          event.preventDefault()
          const files = Array.from(event.dataTransfer.files)
          if (canWrite && files.length > 0) {
            uploads.add(files)
            focusInput()
          }
        }}
      >
        {window !== null && me ? (
          <PostList
            intro={intro}
            me={me}
            window={window}
            unsent={outbox.unsent(window.posts, me.id)}
            targetId={target?.id}
            unreadFrom={state.unreadFrom}
            isDm={kind === 'd'}
            readCounts={state.readCounts}
            onOpenReaders={setReadersOf}
            onSeen={onSeen}
            onUnreadFrom={rootId === undefined ? rewind.mutate : undefined}
            sends={sends + state.jumps}
            loadingBefore={state.loadingBefore}
            beforeFailed={state.beforeError !== null}
            onLoadBefore={conversation.loadBefore}
            loadingAfter={state.loadingAfter}
            afterFailed={state.afterError !== null}
            onLoadAfter={conversation.loadAfter}
            onShowLatest={conversation.showLatest}
            onResend={(id) => {
              outbox.resend(id)
              conversation.showLatest()
              setSends((n) => n + 1)
              focusInput()
            }}
            onCancel={(id) => {
              outbox.cancel(id)
              focusInput()
            }}
            isOwner={isOwner}
            onChanged={applyResult}
            onEditorGone={focusInput}
            onOpenPerson={setPerson}
            onOpenThread={onOpenThread}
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
                <p role="alert">{threadGone ? THREAD_GONE_MESSAGE : errorMessage(state.error)}</p>
                {!threadGone && (
                  <div>
                    <button type="button" className="button" onClick={conversation.load}>
                      もう一度試す
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        )}
        {rewind.error && (
          <p role="alert" className={styles.failed}>
            {postErrorMessage(rewind.error)}
          </p>
        )}
        {canWrite && me ? (
          <>
            {/* 数が多いので読み上げない（docs/screens.md 3.6）。出入りで一覧の高さが動かないよう、場所は空けておく */}
            <p className={styles.typing}>{typing}</p>
            <Composer
              place={{ userId: me.id, workspaceId, kind, conversationId, rootId }}
              label={rootId === undefined ? 'メッセージを入力' : '返信を入力'}
              inputRef={input}
              uploads={uploads}
              onSend={(body, attachments) => {
                outbox.send(body, attachments, appliedSeq)
                conversation.showLatest()
                setSends((n) => n + 1)
              }}
              onTyping={() => sendTyping(place)}
            />
          </>
        ) : (
          closedReason !== null && <p className={styles.closed}>{closedReason}</p>
        )}
        {person && (
          <PersonDialog workspaceId={workspaceId} person={person} onClose={() => setPerson(null)} />
        )}
        {readersOf !== null && (
          <ReadersDialog
            postId={readersOf}
            onCount={(count) => conversation.setReadCount(readersOf, count)}
            onClose={() => setReadersOf(null)}
          />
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
            <blockquote className={styles.quote}>
              {deleting.body}
              {deleting.attachments.length > 0 && <p>添付 {deleting.attachments.length}件</p>}
            </blockquote>
          </ConfirmDialog>
        )}
      </div>
    </MentionContext>
  )
}
