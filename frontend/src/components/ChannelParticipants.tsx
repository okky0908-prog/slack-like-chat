import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState, type FormEvent, type RefObject } from 'react'
import {
  hasErrorCode,
  INVITE_MAX,
  inviteToChannel,
  listChannelMembers,
  listMembers,
  removeFromChannel,
  type Channel,
  type Member,
  type Workspace,
} from '../lib/api/client'
import { useMe } from '../lib/auth'
import { channelMembersKey, refreshChannels } from '../lib/channels'
import { filterMembers } from '../lib/members'
import { errorMessage, NOT_OWNER_MESSAGE } from '../lib/messages'
import { WORKSPACES_KEY } from '../lib/workspaces'
import formStyles from './AuthLayout.module.css'
import { Avatar } from './Avatar'
import styles from './ChannelDetailsDialog.module.css'
import { ConfirmDialog } from './ConfirmDialog'
import { Dialog } from './Dialog'
import dialogStyles from './Dialog.module.css'
import { TextField } from './TextField'

const NOT_PARTICIPANT_MESSAGE = 'その人は、もうこのチャンネルに参加していません'
const INVITE_LIMIT_MESSAGE = `一度に招待できるのは${INVITE_MAX}人までです`
const INVITE_GONE_MESSAGE =
  '招待できない人がいたか、チャンネルがもうありません。一覧を読み直したので、選び直してください'
const INVITE_PUBLIC_MESSAGE = 'パブリックになったため、招待できません'

/**
 * D-03 の参加者（docs/screens.md D-03、AC-F27-1・AC-F27-2）。参加しているチャンネルだけで出す（参加していないパブリックは 403 のため）。
 * 「外す」は参加しているオーナーだけ、「招待する」（D-04）はプライベートだけ。`#general` ではどちらも出さない（AC-F26-2）。
 * 権限そのものはサーバーが確かめる
 */
export function Participants({
  workspace,
  channel,
  headingRef,
}: {
  workspace: Workspace
  channel: Channel
  /** 参加者の見出し。S-20 の参加者の数から開いたとき、ここへフォーカスを置く */
  headingRef: RefObject<HTMLHeadingElement | null>
}) {
  const queryClient = useQueryClient()
  const me = useMe().data
  const key = channelMembersKey(channel.conversationId)
  const participants = useQuery({
    queryKey: key,
    queryFn: () => listChannelMembers(channel.conversationId),
  })
  const [target, setTarget] = useState<Member | null>(null)
  const [inviting, setInviting] = useState(false)
  // 外したあとは、押したボタンが行と一緒に消えるので、確認を閉じたあとに見出しへフォーカスを移す
  const focusAfterRemove = useRef(false)
  useEffect(() => {
    if (focusAfterRemove.current && target === null) {
      focusAfterRemove.current = false
      headingRef.current?.focus()
    }
  }, [target, headingRef])
  const remove = useMutation({
    mutationFn: (member: Member) => removeFromChannel(channel.conversationId, member.id),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: key }),
        refreshChannels(queryClient, workspace.id),
      ])
      focusAfterRemove.current = true
      setTarget(null)
    },
    onError: (error) => {
      if (hasErrorCode(error, 'NOT_FOUND')) {
        // 相手が先に抜けた、またはチャンネルが消えた（消えていれば、D-03 がそのことを出す）
        void queryClient.invalidateQueries({ queryKey: key })
        void refreshChannels(queryClient, workspace.id)
      }
      if (hasErrorCode(error, 'FORBIDDEN')) {
        void queryClient.invalidateQueries({ queryKey: WORKSPACES_KEY })
        void queryClient.invalidateQueries({ queryKey: key })
      }
    },
  })
  const canRemove = (member: Member) =>
    workspace.role === 'owner' && !channel.isGeneral && member.id !== me?.id

  let body
  if (participants.isError) {
    body = (
      <>
        <p className={formStyles.error} role="alert">
          {errorMessage(participants.error)}
        </p>
        <div>
          <button type="button" className="button" onClick={() => void participants.refetch()}>
            もう一度試す
          </button>
        </div>
      </>
    )
  } else if (participants.data === undefined) {
    body = <p className={styles.muted}>読み込み中…</p>
  } else {
    body = (
      <>
        <p className={styles.muted}>{participants.data.length}人</p>
        <ul className={styles.people} aria-label="参加者">
          {participants.data.map((m) => (
            <li key={m.id} className={styles.person}>
              <Avatar displayName={m.displayName} avatarUrl={m.avatarUrl} />
              <p className={styles.who}>
                <span className={styles.personName} data-testid="participant-name">
                  {m.displayName}
                </span>{' '}
                <span className={styles.muted}>@{m.username}</span>
                {m.role === 'owner' && <span className={styles.badge}>オーナー</span>}
              </p>
              {canRemove(m) && (
                <button
                  type="button"
                  className="button"
                  aria-label={`${m.displayName} を外す`}
                  onClick={() => {
                    remove.reset()
                    setTarget(m)
                  }}
                >
                  外す
                </button>
              )}
            </li>
          ))}
        </ul>
        {channel.isPrivate && (
          <div>
            <button type="button" className="button" onClick={() => setInviting(true)}>
              招待する
            </button>
          </div>
        )}
      </>
    )
  }

  return (
    <section className={styles.section}>
      <h3 ref={headingRef} tabIndex={-1} className={styles.sectionTitle}>
        参加者
      </h3>
      {body}
      {target && (
        <ConfirmDialog
          title="チャンネルから外す"
          actionLabel="外す"
          pendingLabel="外しています…"
          danger
          pending={remove.isPending}
          error={remove.isError ? removeErrorMessage(remove.error) : ''}
          onConfirm={() => remove.mutate(target)}
          onClose={() => {
            remove.reset()
            setTarget(null)
          }}
        >
          <p>
            {target.displayName} さんは、すぐにこのチャンネルを見られなくなります。
            {channel.isPrivate
              ? 'プライベートなので、招待されないと戻れません。'
              : 'パブリックなので、また参加できます。'}
          </p>
        </ConfirmDialog>
      )}
      {inviting && participants.data && (
        <InviteDialog
          workspace={workspace}
          channel={channel}
          participants={participants.data}
          onClose={() => setInviting(false)}
        />
      )}
    </section>
  )
}

function removeErrorMessage(error: unknown) {
  if (hasErrorCode(error, 'NOT_FOUND')) {
    return NOT_PARTICIPANT_MESSAGE
  }
  if (hasErrorCode(error, 'FORBIDDEN')) {
    return NOT_OWNER_MESSAGE
  }
  return errorMessage(error)
}

/**
 * D-04 人を招待する（docs/screens.md D-04、AC-F23-2・AC-F23-4）。まだ参加していないメンバーを、絞り込んで複数選ぶ。
 * 選んだ人は、絞り込みで隠れても選んだまま。一度に INVITE_MAX 人まで
 */
function InviteDialog({
  workspace,
  channel,
  participants,
  onClose,
}: {
  workspace: Workspace
  channel: Channel
  participants: Member[]
  onClose: () => void
}) {
  const queryClient = useQueryClient()
  const membersKey = ['members', workspace.id]
  const members = useQuery({ queryKey: membersKey, queryFn: () => listMembers(workspace.id) })
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<number[]>([])
  const joined = new Set(participants.map((p) => p.id))
  const candidates = members.data?.filter((m) => !joined.has(m.id)) ?? []
  // 読み直して候補から外れた人（招待された・抜けた）は、選んだ数に入れない
  const chosen = selected.filter((id) => candidates.some((c) => c.id === id))
  const over = chosen.length > INVITE_MAX
  const invite = useMutation({
    mutationFn: () => inviteToChannel(channel.conversationId, chosen),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: channelMembersKey(channel.conversationId) }),
        refreshChannels(queryClient, workspace.id),
      ])
      onClose()
    },
    onError: (error) => {
      if (hasErrorCode(error, 'NOT_FOUND', 'FORBIDDEN')) {
        // メンバーでなくなった人がいた・チャンネルが消えた・パブリックになった
        void queryClient.invalidateQueries({ queryKey: membersKey })
        void queryClient.invalidateQueries({ queryKey: channelMembersKey(channel.conversationId) })
        void refreshChannels(queryClient, workspace.id)
      }
    },
  })
  const toggle = (id: number) =>
    setSelected((current) =>
      current.includes(id) ? current.filter((s) => s !== id) : [...current, id],
    )
  const submit = (event: FormEvent) => {
    event.preventDefault()
    invite.mutate()
  }

  let body
  if (members.isError) {
    body = (
      <>
        <p className={formStyles.error} role="alert">
          {errorMessage(members.error)}
        </p>
        <div>
          <button type="button" className="button" onClick={() => void members.refetch()}>
            もう一度試す
          </button>
        </div>
      </>
    )
  } else if (members.data === undefined) {
    body = <p className={styles.muted}>読み込み中…</p>
  } else if (candidates.length === 0) {
    body = <p>招待できるメンバーはいません</p>
  } else {
    const shown = filterMembers(candidates, query)
    body = (
      <>
        <TextField
          label="絞り込み"
          hint="表示名かユーザーID の一部"
          type="search"
          autoComplete="off"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <fieldset className={styles.candidates}>
          <legend>招待する人</legend>
          {shown.length === 0 ? (
            <p>見つかりません</p>
          ) : (
            shown.map((m) => (
              <label key={m.id} className={styles.person}>
                <input
                  type="checkbox"
                  checked={chosen.includes(m.id)}
                  onChange={() => toggle(m.id)}
                />
                <Avatar displayName={m.displayName} avatarUrl={m.avatarUrl} />
                <span className={styles.who}>
                  <span className={styles.personName}>{m.displayName}</span>{' '}
                  <span className={styles.muted}>@{m.username}</span>
                </span>
              </label>
            ))
          )}
        </fieldset>
        <p className={styles.muted}>
          {chosen.length === 0 ? 'まだだれも選んでいません' : `${chosen.length}人を選んでいます`}
        </p>
      </>
    )
  }
  let error = ''
  if (over) {
    error = INVITE_LIMIT_MESSAGE
  } else if (invite.isError) {
    error = inviteErrorMessage(invite.error)
  }

  return (
    <Dialog title="人を招待する" onClose={onClose}>
      <form className={formStyles.form} onSubmit={submit} noValidate>
        <p>招待した人は、過去の投稿も読めるようになります</p>
        {body}
        <p className={formStyles.error} role="alert">
          {error}
        </p>
        <div className={dialogStyles.actions}>
          <button type="button" className="button" onClick={onClose}>
            やめる
          </button>
          <button
            type="submit"
            className="button button-primary"
            disabled={chosen.length === 0 || over || invite.isPending}
          >
            {invite.isPending ? '招待しています…' : '招待する'}
          </button>
        </div>
      </form>
    </Dialog>
  )
}

function inviteErrorMessage(error: unknown) {
  if (hasErrorCode(error, 'NOT_FOUND')) {
    return INVITE_GONE_MESSAGE
  }
  if (hasErrorCode(error, 'FORBIDDEN')) {
    return INVITE_PUBLIC_MESSAGE
  }
  if (hasErrorCode(error, 'VALIDATION_ERROR')) {
    return INVITE_LIMIT_MESSAGE
  }
  return errorMessage(error)
}
