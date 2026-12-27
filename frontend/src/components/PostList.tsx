import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Me, Post, PostResult, ReadCounts } from '../lib/api/client'
import { formatDay } from '../lib/datetime'
import type { UnsentPost } from '../lib/outbox'
import { useReactions } from '../lib/reactions'
import type { PostWindow } from '../lib/realtime/posts'
import type { Person } from './PersonDialog'
import { PostEditor } from './PostEditor'
import { PostItem } from './PostItem'
import styles from './PostList.module.css'
import { ReactionPeopleDialog, Reactions } from './Reactions'
import { Readers } from './Readers'

/** 下からこの距離までは、下まで見ているとみなす（px） */
const NEAR_BOTTOM = 40
/** 上・下の端からこの距離まで進んだら、続きを読み込む（px） */
const NEAR_EDGE = 200
/** 開いたとき、「ここから未読」の線の上に見せる高さ（px） */
const ABOVE_LINE = 40

interface Props {
  /** 最初の投稿の上に出す、始まりの文。スレッドでは、代わりに元の投稿と返信の数を出す */
  intro?: string
  me: Me
  window: PostWindow
  unsent: UnsentPost[]
  /** 初めに真ん中に出して、目立たせる投稿 */
  targetId?: number
  /** 「ここから未読」の線を引く場所（seq） */
  unreadFrom: number | null
  isDm: boolean
  /** 自分の投稿の、読んだ人の数 */
  readCounts: ReadCounts
  /** 読んだ人の一覧を開く */
  onOpenReaders: (postId: number) => void
  /** ここまで表示した。`isEnd` は、最新の投稿か。`visible` は、今見えている投稿。タブが裏にあるときは呼ばない */
  onSeen: (seq: number, isEnd: boolean, visible: Post[]) => void
  /** 「ここから未読にする」。スレッドの中では渡さない */
  onUnreadFrom?: (post: Post) => void
  /** 自分が送った・最新へ移った回数。増えたら下へ移る */
  sends: number
  loadingBefore: boolean
  beforeFailed: boolean
  onLoadBefore: () => void
  loadingAfter: boolean
  afterFailed: boolean
  onLoadAfter: () => void
  /** 下に続きがあるときに、最新へ移る */
  onShowLatest: () => void
  onResend: (clientPostId: string) => void
  onCancel: (clientPostId: string) => void
  /** オーナーか。他人の投稿も消せる（F-41） */
  isOwner: boolean
  /** 編集したとき・リアクションを変えたとき */
  onChanged: (result: PostResult) => void
  /** 編集をやめたとき、投稿がもう一覧になかった */
  onEditorGone: () => void
  onDelete: (post: Post) => void
  onOpenPerson: (person: Person) => void
  /** スレッドを開く。スレッドの中では渡さない（返信への返信はない） */
  onOpenThread?: (rootId: number) => void
}

/**
 * 投稿の一覧（docs/screens.md 3.2・S-20）。本体と、スレッドの返信で使う。
 * 下まで見ているときは、届いた投稿に付いていく。上を見ているときは、上に続きを足しても下に届いても、見ている位置を変えない
 */
export function PostList({
  intro,
  me,
  window,
  unsent,
  targetId,
  unreadFrom,
  isDm,
  readCounts,
  onOpenReaders,
  onSeen,
  onUnreadFrom,
  sends,
  loadingBefore,
  beforeFailed,
  onLoadBefore,
  loadingAfter,
  afterFailed,
  onLoadAfter,
  onShowLatest,
  onResend,
  onCancel,
  isOwner,
  onChanged,
  onEditorGone,
  onDelete,
  onOpenPerson,
  onOpenThread,
}: Props) {
  const { root, posts, users, hasBefore, hasAfter } = window
  /** 編集を始めたときの投稿。途中で消えても、書いたものを失わないように、元の場所に欄を残す（AC-F32-5） */
  const [editing, setEditing] = useState<Post[]>([])
  const isListed = (id: number) => posts.some((p) => p.id === id)
  const shown = [...posts, ...editing.filter((p) => !isListed(p.id) && p.id !== root?.id)].sort(
    (a, b) => a.seq - b.seq,
  )
  const closeEditor = (id: number) => {
    setEditing((current) => current.filter((p) => p.id !== id))
    if (!isListed(id) && id !== root?.id) {
      onEditorGone()
    }
  }
  /** 線の下の投稿。範囲の初めの投稿より前にも未読があるかもしれないときは、出さない */
  const lineAt =
    unreadFrom === null
      ? undefined
      : shown.find((p, i) => p.seq >= unreadFrom && (i > 0 || !hasBefore || p.seq === unreadFrom))
  const list = useRef<HTMLDivElement>(null)
  const line = useRef<HTMLDivElement>(null)
  const listed = root === null ? shown : [root, ...shown]
  const reactions = useReactions(list, listed, me.id, onChanged)
  /** リアクションした人（D-07）を開いている投稿 */
  const [peopleOf, setPeopleOf] = useState<number | null>(null)
  const peoplePost = listed.find((p) => p.id === peopleOf)
  /** 最新の投稿を、下まで見ているか */
  const following = useRef(targetId === undefined && unreadFrom === null)
  /** 初めの位置を決めたか */
  const placed = useRef(targetId === undefined && unreadFrom === null)
  /** 前に描いたとき、下に続きがあったか */
  const hadAfter = useRef(hasAfter)
  /** 見えている中で一番上の投稿と、その位置。描いたあとにずれた分を、スクロールで戻す */
  const anchor = useRef<{ id: number; top: number } | null>(null)
  /** 最後に見た・直したあとのスクロールの位置 */
  const seenTop = useRef(0)
  const lastSeq = posts.at(-1)?.seq ?? 0
  const seenSeq = useRef(lastSeq)
  const seenSends = useRef(sends)
  const [hasNew, setHasNew] = useState(false)

  const rememberAnchor = () => {
    const { scrollTop } = list.current!
    seenTop.current = scrollTop
    // スレッドの元の投稿は、続きがその下に足されるので、目印にしない（一覧の直下にない）
    const articles = [...list.current!.querySelectorAll<HTMLElement>(':scope > [data-post-id]')]
    const first = articles.find((e) => e.offsetTop + e.offsetHeight > scrollTop)
    anchor.current =
      first === undefined ? null : { id: Number(first.dataset.postId), top: first.offsetTop }
  }
  const isNearBottom = () => {
    const { scrollHeight, scrollTop, clientHeight } = list.current!
    return scrollHeight - scrollTop - clientHeight < NEAR_BOTTOM
  }
  const position = (id: number) =>
    list.current!.querySelector<HTMLElement>(`[data-post-id="${id}"]`)?.offsetTop
  const toBottom = () => {
    following.current = true
    list.current!.scrollTop = list.current!.scrollHeight
    seenTop.current = list.current!.scrollTop
    setHasNew(false)
  }

  // 描くたびに、画面に出る前に位置を直す
  useLayoutEffect(() => {
    const element = list.current!
    if (!placed.current) {
      placed.current = true
      const target = element.querySelector<HTMLElement>(`[data-post-id="${targetId}"]`)
      if (target) {
        // 真ん中に出す。枠より高ければ、初めから読めるようにする
        const above = Math.max(0, (element.clientHeight - target.offsetHeight) / 2)
        element.scrollTop = target.offsetTop - above
        rememberAnchor()
        return
      }
      if (line.current) {
        // 下まで出しても線が見えるときは、ブラウザが下で止める
        element.scrollTop = line.current.offsetTop - ABOVE_LINE
        following.current = !hasAfter && isNearBottom()
        rememberAnchor()
        return
      }
      following.current = !hasAfter
    }
    // 上へ動かしてから scroll の通知が来るまでの間に描き直しても、下へ引き戻さない。
    // 投稿が減って位置が詰まったときは、下に着いたままなので付いていく
    if (element.scrollTop < seenTop.current && !isNearBottom()) {
      following.current = false
    }
    // 続きを最後まで読み終えた
    if (hadAfter.current && !hasAfter && isNearBottom()) {
      following.current = true
    }
    if (seenSends.current !== sends) {
      seenSends.current = sends
      following.current = true
    }
    if (following.current) {
      element.scrollTop = element.scrollHeight
    } else if (anchor.current !== null) {
      const top = position(anchor.current.id)
      if (top !== undefined) {
        element.scrollTop += top - anchor.current.top
      }
    }
    rememberAnchor()
  })

  useEffect(() => {
    // 下の続きを足したときは、新しい投稿とはみなさない
    if (lastSeq > seenSeq.current && !hadAfter.current) {
      setHasNew(!following.current)
    }
    seenSeq.current = lastSeq
    hadAfter.current = hasAfter
  }, [lastSeq, hasAfter])

  /** 表示した一番下の投稿を知らせる（F-52）。下の端が見えたか、枠より高い投稿なら、枠の半分まで見えたら表示したとみなす */
  const reportSeen = () => {
    const element = list.current
    // 画面を閉じる途中でも、大きさの変化が届くことがある
    if (element === null || element.clientHeight === 0 || document.visibilityState !== 'visible') {
      return
    }
    const { clientHeight, scrollTop } = element
    const visible = new Set<number>()
    let lastId = 0
    for (const e of element.querySelectorAll<HTMLElement>(':scope > [data-post-id]')) {
      const reached =
        e.offsetTop + Math.min(e.offsetHeight, clientHeight / 2) <= scrollTop + clientHeight + 1
      if (reached) {
        lastId = Number(e.dataset.postId)
        if (e.offsetTop + e.offsetHeight > scrollTop) {
          visible.add(lastId)
        }
      }
    }
    const post = shown.find((p) => p.id === lastId)
    if (post) {
      onSeen(
        post.seq,
        !hasAfter && post.seq >= lastSeq,
        shown.filter((p) => visible.has(p.id)),
      )
    }
  }
  // 描くたびに確かめる。タブが表に戻ったときも、取りこぼしの確認（docs/api.md 5.2）で描き直すので、ここで送る
  const latestReport = useRef(reportSeen)
  useEffect(() => {
    latestReport.current = reportSeen
    reportSeen()
  })

  // 入力欄が伸びる・窓の大きさが変わると、一覧の高さが変わる。下まで見ていたら、下のままにする
  useEffect(() => {
    const element = list.current!
    const observer = new ResizeObserver(() => {
      if (following.current) {
        element.scrollTop = element.scrollHeight
        seenTop.current = element.scrollTop
      }
      latestReport.current()
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  // 50件でも枠が埋まらなければ、スクロールできないので、ここで続きを読む
  useEffect(() => {
    const element = list.current!
    if (element.clientHeight > 0 && element.scrollHeight <= element.clientHeight) {
      if (hasBefore && !beforeFailed) {
        onLoadBefore()
      }
      if (hasAfter && !afterFailed) {
        onLoadAfter()
      }
    }
  })

  const onScroll = () => {
    const element = list.current!
    following.current = !hasAfter && isNearBottom()
    if (following.current) {
      setHasNew(false)
    }
    rememberAnchor()
    reportSeen()
    if (element.scrollTop < NEAR_EDGE && hasBefore && !beforeFailed) {
      onLoadBefore()
    }
    const below = element.scrollHeight - element.scrollTop - element.clientHeight
    if (below < NEAR_EDGE && hasAfter && !afterFailed) {
      onLoadAfter()
    }
  }

  const days = [...shown.map((p) => p.createdAt), ...unsent.map((u) => u.submittedAt)].map((iso) =>
    formatDay(iso),
  )
  const dayLine = (index: number) =>
    days[index] !== days[index - 1] && (
      // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- hr には文字を入れられない
      <div role="separator" aria-label={days[index]} className={styles.day}>
        <span aria-hidden="true">{days[index]}</span>
      </div>
    )

  const item = (post: Post) => {
    const started = editing.find((p) => p.id === post.id)
    const isMine = post.authorId === me.id
    const exists = post.deletedAt === null
    return (
      <PostItem
        postId={post.id}
        highlighted={post.id === targetId}
        author={users[post.authorId]}
        onOpenAuthor={() => onOpenPerson({ id: post.authorId, ...users[post.authorId] })}
        createdAt={post.createdAt}
        body={exists ? post.body : null}
        mentions={post.mentions}
        attachments={post.attachments}
        edited={exists && post.editedAt !== null}
        editor={
          started && (
            <PostEditor
              postId={post.id}
              body={started.body ?? ''}
              hasAttachments={started.attachments.length > 0}
              onSaved={onChanged}
              onClose={() => closeEditor(post.id)}
            />
          )
        }
        reactions={
          exists && (
            <Reactions
              post={post}
              users={users}
              meId={me.id}
              picking={!started && reactions.picking === post.id}
              error={reactions.errorOf(post.id)}
              onToggle={(emoji) => reactions.toggle(post, emoji)}
              onClosePicker={() => reactions.closePicker(post.id)}
              onOpenPeople={() => setPeopleOf(post.id)}
            />
          )
        }
        readers={
          exists &&
          isMine && (
            <Readers
              post={post}
              isDm={isDm}
              count={readCounts[post.id] ?? 0}
              onOpen={() => onOpenReaders(post.id)}
            />
          )
        }
        onReact={exists ? () => reactions.togglePicker(post.id) : undefined}
        reacting={reactions.picking === post.id}
        replies={
          onOpenThread && post.replyCount > 0
            ? { count: post.replyCount, lastAt: post.lastReplyAt }
            : undefined
        }
        onReply={onOpenThread && (() => onOpenThread(post.id))}
        onUnreadFrom={exists && onUnreadFrom ? () => onUnreadFrom(post) : undefined}
        onEdit={exists && isMine ? () => setEditing((now) => [...now, post]) : undefined}
        onDelete={exists && (isMine || isOwner) ? () => onDelete(post) : undefined}
      />
    )
  }

  return (
    <div className={styles.frame}>
      {/*
        読み上げは、届いた投稿だけにする。続きを足す間は止める。
        中に押せるものがなくてもキーボードでスクロールできるように、フォーカスを置けるようにする
      */}
      <div
        ref={list}
        role="log"
        aria-label={root === null ? '投稿' : '返信'}
        aria-live={loadingBefore || loadingAfter ? 'off' : 'polite'}
        // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex
        tabIndex={0}
        className={styles.list}
        onScroll={onScroll}
      >
        {root !== null && (
          <div>
            {item(root)}
            <p className={styles.replyCount}>
              {root.replyCount > 0 ? `返信 ${root.replyCount}件` : 'まだ返信がありません'}
            </p>
          </div>
        )}
        {hasBefore ? (
          <div className={styles.more}>
            {beforeFailed ? (
              <>
                <span>続きを読めませんでした</span>
                <button type="button" className="link-button" onClick={onLoadBefore}>
                  もう一度試す
                </button>
              </>
            ) : (
              loadingBefore && '続きを読み込んでいます…'
            )}
          </div>
        ) : (
          root === null && (
            <div className={styles.intro}>
              <p className={styles.introTitle}>{intro}</p>
              {posts.length === 0 && unsent.length === 0 && (
                <p className={styles.muted}>まだ投稿がありません。最初のメッセージを送りましょう</p>
              )}
            </div>
          )
        )}
        {shown.map((post, i) => (
          <Fragment key={post.id}>
            {dayLine(i)}
            {post === lineAt && (
              // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- hr には文字を入れられない
              <div ref={line} role="separator" aria-label="ここから未読" className={styles.unread}>
                <span aria-hidden="true">ここから未読</span>
              </div>
            )}
            {item(post)}
          </Fragment>
        ))}
        {hasAfter && (
          <div className={styles.more}>
            {afterFailed ? (
              <>
                <span>続きを読めませんでした</span>
                <button type="button" className="link-button" onClick={onLoadAfter}>
                  もう一度試す
                </button>
              </>
            ) : (
              loadingAfter && '続きを読み込んでいます…'
            )}
          </div>
        )}
        {unsent.map((sent, i) => (
          <Fragment key={sent.clientPostId}>
            {dayLine(shown.length + i)}
            <PostItem
              author={me}
              createdAt={sent.submittedAt}
              body={sent.body}
              attachments={sent.attachments}
              sending={!sent.failed}
              failed={
                sent.failed && {
                  onResend: () => onResend(sent.clientPostId),
                  onCancel: () => onCancel(sent.clientPostId),
                }
              }
            />
          </Fragment>
        ))}
      </div>
      {peoplePost && (
        <ReactionPeopleDialog post={peoplePost} users={users} onClose={() => setPeopleOf(null)} />
      )}
      {(hasNew || hasAfter) && (
        <button
          type="button"
          className={styles.newPosts}
          onClick={hasAfter ? onShowLatest : toBottom}
        >
          <span aria-hidden="true">↓ </span>
          {hasNew || window.hasNew ? '新しい' : '最新の'}
          {root === null ? '投稿' : '返信'}
        </button>
      )}
    </div>
  )
}
