import { useEffect, useRef } from 'react'
import type { Post, UserSummary } from '../lib/api/client'
import { EMOJIS, hasReacted } from '../lib/reactions'
import { Avatar } from './Avatar'
import { Dialog } from './Dialog'
import dialogStyles from './Dialog.module.css'
import styles from './Reactions.module.css'

type Users = Record<string, UserSummary>

/** 投稿に付いたリアクションと、選ぶ候補（docs/screens.md 3.2、F-36） */
export function Reactions({
  post,
  users,
  meId,
  picking,
  error,
  onToggle,
  onClosePicker,
  onOpenPeople,
}: {
  post: Post
  users: Users
  meId: number
  /** 候補を開いているか */
  picking: boolean
  error: string | null
  onToggle: (emoji: string) => void
  onClosePicker: () => void
  onOpenPeople: () => void
}) {
  const { reactions } = post
  return (
    <>
      {reactions.length > 0 && (
        <div className={styles.reactions}>
          {reactions.map(({ emoji, userIds }) => (
            <button
              key={emoji}
              type="button"
              className={styles.reaction}
              aria-label={peopleLabel(emoji, userIds)}
              aria-pressed={userIds.includes(meId)}
              title={userIds.map((id) => users[id].displayName).join('、')}
              onClick={() => onToggle(emoji)}
            >
              {EMOJIS[emoji]} {userIds.length}
            </button>
          ))}
          <button type="button" className="link-button" onClick={onOpenPeople}>
            付けた人
          </button>
        </div>
      )}
      {picking && (
        <Picker
          isOn={(emoji) => hasReacted(post, emoji, meId)}
          onPick={(emoji) => {
            onClosePicker()
            onToggle(emoji)
          }}
          onClose={onClosePicker}
        />
      )}
      {error !== null && (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      )}
    </>
  )
}

const peopleLabel = (emoji: string, userIds: number[]) => `${EMOJIS[emoji]} ${userIds.length}人`

function Picker({
  isOn,
  onPick,
  onClose,
}: {
  isOn: (emoji: string) => boolean
  onPick: (emoji: string) => void
  onClose: () => void
}) {
  const first = useRef<HTMLButtonElement>(null)
  useEffect(() => first.current?.focus(), [])
  return (
    // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- 中のボタンのキーが上がってくるのを受けるだけ
    <div
      // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- fieldset は、フォームの欄をまとめるもの
      role="group"
      aria-label="リアクションを選ぶ"
      className={styles.picker}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          // スレッドまで閉じない
          event.stopPropagation()
          onClose()
        }
      }}
    >
      {Object.entries(EMOJIS).map(([emoji, symbol], i) => (
        <button
          key={emoji}
          ref={i === 0 ? first : undefined}
          type="button"
          aria-pressed={isOn(emoji)}
          onClick={() => onPick(emoji)}
        >
          {symbol}
        </button>
      ))}
    </div>
  )
}

/** 人のアバターと名前の一覧 */
export function PeopleList({
  label,
  userIds,
  users,
}: {
  label: string
  userIds: number[]
  users: Users
}) {
  return (
    <ul className={styles.people} aria-label={label}>
      {userIds.map((id) => (
        <li key={id}>
          <Avatar displayName={users[id].displayName} avatarUrl={users[id].avatarUrl} />
          <span data-testid="person-name">{users[id].displayName}</span>
        </li>
      ))}
    </ul>
  )
}

/** D-07 人の一覧（docs/screens.md 2章）。リアクションを付けた人を、絵文字ごとに出す */
export function ReactionPeopleDialog({
  post,
  users,
  onClose,
}: {
  post: Post
  users: Users
  onClose: () => void
}) {
  const close = useRef<HTMLButtonElement>(null)
  return (
    <Dialog title="リアクションした人" onClose={onClose} initialFocus={close}>
      <div className={styles.groups}>
        {post.reactions.map(({ emoji, userIds }) => (
          <section key={emoji}>
            <h3>{peopleLabel(emoji, userIds)}</h3>
            <PeopleList label={peopleLabel(emoji, userIds)} userIds={userIds} users={users} />
          </section>
        ))}
        {post.reactions.length === 0 && <p>リアクションはなくなりました</p>}
      </div>
      <div className={dialogStyles.actions}>
        <button ref={close} type="button" className="button" onClick={onClose}>
          閉じる
        </button>
      </div>
    </Dialog>
  )
}
