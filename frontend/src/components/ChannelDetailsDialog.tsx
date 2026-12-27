import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useEffect, useId, useRef, useState, type FormEvent, type RefObject } from 'react'
import {
  deleteChannel,
  hasErrorCode,
  leaveChannel,
  muteChannel,
  setChannelVisibility,
  updateChannel,
  type Channel,
  type Sidebar,
  type Workspace,
} from '../lib/api/client'
import {
  channelFieldErrors,
  channelLabel,
  refreshChannels,
  sidebarKey,
  useChannels,
  useSidebar,
} from '../lib/channels'
import { CHANNEL_GONE_MESSAGE, errorMessage, NOT_OWNER_MESSAGE } from '../lib/messages'
import { WORKSPACES_KEY } from '../lib/workspaces'
import formStyles from './AuthLayout.module.css'
import styles from './ChannelDetailsDialog.module.css'
import { Participants } from './ChannelParticipants'
import { ConfirmDialog } from './ConfirmDialog'
import { Dialog } from './Dialog'
import dialogStyles from './Dialog.module.css'
import { TextField } from './TextField'

type Action = 'leave' | 'visibility' | 'delete'

/**
 * 開いている確認。確認の題・文と、送る向き（公開の切替）は、開いたときのチャンネルの中身から決める
 * （切り替えたあとの読み直しの途中で、確認が反対の文に変わらないように）
 */
interface Confirming {
  kind: Action
  channel: Channel
}

/**
 * D-03 チャンネルの詳細（docs/screens.md D-03）。概要（名前・説明と編集）、参加者（一覧・外す・招待）、設定（ミュート・退出・公開の切替・削除）。
 * 中身はチャンネルの一覧から読むので、編集・切替のあとは、読み直した新しい中身を出す。
 * 出す操作は、役割と参加しているかで決める（`#general` は説明の編集とミュートだけ。AC-F26-2）。権限そのものはサーバーが確かめる。
 */
export function ChannelDetailsDialog({
  workspace,
  conversationId,
  onClose,
  onRemoved,
  focusParticipants = false,
}: {
  workspace: Workspace
  conversationId: number
  onClose: () => void
  /** 退出・削除のあと。開いていたチャンネルなら、呼ぶ側が `#general` へ移る */
  onRemoved: () => void
  /** 開いたときに、参加者の見出しへフォーカスを置く（S-20 の参加者の数から開いたとき） */
  focusParticipants?: boolean
}) {
  const channels = useChannels(workspace.id)
  const channel = channels.data?.find((c) => c.conversationId === conversationId)
  const participantsHeading = useRef<HTMLHeadingElement>(null)
  return (
    <Dialog
      title="チャンネルの詳細"
      onClose={onClose}
      initialFocus={focusParticipants ? participantsHeading : undefined}
    >
      {channel ? (
        <Details
          workspace={workspace}
          channel={channel}
          onRemoved={onRemoved}
          participantsHeading={participantsHeading}
        />
      ) : (
        <p>{channels.data === undefined ? '読み込み中…' : CHANNEL_GONE_MESSAGE}</p>
      )}
      <div className={dialogStyles.actions}>
        <button type="button" className="button" onClick={onClose}>
          閉じる
        </button>
      </div>
    </Dialog>
  )
}

function Details({
  workspace,
  channel,
  onRemoved,
  participantsHeading,
}: {
  workspace: Workspace
  channel: Channel
  onRemoved: () => void
  participantsHeading: RefObject<HTMLHeadingElement | null>
}) {
  const queryClient = useQueryClient()
  const owner = workspace.role === 'owner'
  const general = channel.isGeneral
  const label = channelLabel(channel)
  const [editing, setEditing] = useState(false)
  const [confirm, setConfirm] = useState<Confirming | null>(null)
  const editButton = useRef<HTMLButtonElement>(null)
  // 編集を閉じたら（保存・やめる）、編集のボタンへフォーカスを戻す。ボタンは閉じて描き直したあとにできるので、そのあとで移す
  const refocusEdit = useRef(false)
  useEffect(() => {
    if (!editing && refocusEdit.current) {
      refocusEdit.current = false
      editButton.current?.focus()
    }
  }, [editing])
  const action = useMutation({
    mutationFn: ({ kind, channel: target }: Confirming) => {
      if (kind === 'leave') {
        return leaveChannel(target.conversationId)
      }
      if (kind === 'delete') {
        return deleteChannel(target.conversationId)
      }
      return setChannelVisibility(target.conversationId, !target.isPrivate)
    },
    onSuccess: async (_, { kind }) => {
      if (kind === 'visibility') {
        await refreshChannels(queryClient, workspace.id)
        setConfirm(null)
        return
      }
      // 先に移ってから読み直す（読み直しが先だと、移る前に「参加する」や「見つかりません」が一瞬出る）
      onRemoved()
      void refreshChannels(queryClient, workspace.id)
    },
    onError: (error) => {
      if (hasErrorCode(error, 'NOT_FOUND')) {
        void refreshChannels(queryClient, workspace.id)
      }
      if (hasErrorCode(error, 'FORBIDDEN')) {
        void queryClient.invalidateQueries({ queryKey: WORKSPACES_KEY })
      }
    },
  })
  const open = (kind: Action) => {
    action.reset()
    setConfirm({ kind, channel })
  }

  const canLeave = channel.joined && !general
  const canSwitch = owner && channel.joined && !general
  // 参加していないプライベートは、一覧に出ないのでここへ来ない
  const canDelete = owner && !general

  return (
    <>
      <section className={styles.section}>
        <h3 className={styles.sectionTitle}>概要</h3>
        {editing ? (
          <EditForm
            channel={channel}
            workspaceId={workspace.id}
            onDone={() => {
              refocusEdit.current = true
              setEditing(false)
            }}
          />
        ) : (
          <>
            <p className={styles.name}>{label}</p>
            <p className={channel.description ? undefined : styles.muted}>
              {channel.description || '説明はありません'}
            </p>
            {owner && (
              <div>
                <button
                  ref={editButton}
                  type="button"
                  className="button"
                  onClick={() => setEditing(true)}
                >
                  編集
                </button>
              </div>
            )}
          </>
        )}
      </section>
      {channel.joined && (
        <Participants workspace={workspace} channel={channel} headingRef={participantsHeading} />
      )}
      {(channel.joined || canDelete) && (
        <section className={styles.section}>
          <h3 className={styles.sectionTitle}>設定</h3>
          {channel.joined && (
            <Mute workspaceId={workspace.id} conversationId={channel.conversationId} />
          )}
          {canSwitch && (
            <div className={styles.row}>
              <p className={styles.muted}>
                今は{channel.isPrivate ? 'プライベート' : 'パブリック'}です
              </p>
              <button type="button" className="button" onClick={() => open('visibility')}>
                {channel.isPrivate ? 'パブリックにする' : 'プライベートにする'}
              </button>
            </div>
          )}
          <div className={styles.buttons}>
            {canLeave && (
              <button type="button" className="button" onClick={() => open('leave')}>
                チャンネルから退出する
              </button>
            )}
            {canDelete && (
              <button type="button" className="button button-danger" onClick={() => open('delete')}>
                チャンネルを削除する
              </button>
            )}
          </div>
        </section>
      )}
      {confirm && (
        <ConfirmDialog
          {...confirmText(confirm)}
          pending={action.isPending}
          error={action.isError ? actionErrorMessage(action.error) : ''}
          onConfirm={() => action.mutate(confirm)}
          onClose={() => {
            action.reset()
            setConfirm(null)
          }}
        />
      )}
    </>
  )
}

/** 自分だけのミュートの切替（F-55）。今の値はサイドバーから読む */
function Mute({ workspaceId, conversationId }: { workspaceId: number; conversationId: number }) {
  const queryClient = useQueryClient()
  const joined = useSidebar(workspaceId).data?.channels.find(
    (c) => c.conversationId === conversationId,
  )
  const mute = useMutation({
    mutationFn: (isMuted: boolean) => muteChannel(conversationId, isMuted),
    onSuccess: (_, isMuted) => {
      queryClient.setQueryData<Sidebar>(
        sidebarKey(workspaceId),
        (sidebar) =>
          sidebar && {
            ...sidebar,
            channels: sidebar.channels.map((c) =>
              c.conversationId === conversationId ? { ...c, isMuted } : c,
            ),
          },
      )
    },
    onError: (error) => {
      if (hasErrorCode(error, 'NOT_FOUND')) {
        void refreshChannels(queryClient, workspaceId)
      }
    },
  })
  if (joined === undefined) {
    return null
  }
  return (
    <>
      <div className={styles.row}>
        <p className={styles.muted}>
          {joined.isMuted
            ? '今はミュート中です。メンションと、参加したスレッドの返信だけを知らせます'
            : '今は通知しています'}
        </p>
        <button
          type="button"
          className="button"
          onClick={() => !mute.isPending && mute.mutate(!joined.isMuted)}
        >
          {joined.isMuted ? 'ミュートを解除する' : 'ミュートする'}
        </button>
      </div>
      {mute.error && (
        <p className={formStyles.error} role="alert">
          {actionErrorMessage(mute.error)}
        </p>
      )}
    </>
  )
}

/** 確認の題・文・ボタン（docs/screens.md D-05。何が起きるかと、戻せるかを示す） */
function confirmText({ kind, channel }: Confirming) {
  const last = channel.isPrivate && channel.memberCount === 1
  if (kind === 'leave') {
    let body = 'パブリックなので、また参加できます。'
    if (last) {
      body =
        '参加しているのがあなただけなので、退出するとチャンネルが削除されます。投稿も消え、元に戻せません。'
    } else if (channel.isPrivate) {
      body = 'プライベートなので、招待されないと戻れません。'
    }
    return {
      title: 'チャンネルから退出する',
      children: <p>{body}</p>,
      actionLabel: last ? '退出して削除する' : '退出する',
      pendingLabel: '退出しています…',
      danger: last,
    }
  }
  if (kind === 'delete') {
    return {
      title: 'チャンネルを削除する',
      children: <p>{channelLabel(channel)} の投稿と添付をすべて消します。元に戻せません。</p>,
      actionLabel: '削除する',
      pendingLabel: '削除しています…',
      danger: true,
    }
  }
  const title = channel.isPrivate ? 'パブリックにする' : 'プライベートにする'
  return {
    title,
    children: (
      <p>
        {channel.isPrivate
          ? 'ワークスペースの全員が見つけて参加でき、過去の投稿と添付も、参加した人に見えるようになります。'
          : '参加していない人の一覧から消え、招待された人しか参加できなくなります。今の参加者は変わりません。'}
      </p>
    ),
    actionLabel: title,
    pendingLabel: '切り替えています…',
  }
}

function actionErrorMessage(error: unknown) {
  if (hasErrorCode(error, 'NOT_FOUND')) {
    return CHANNEL_GONE_MESSAGE
  }
  if (hasErrorCode(error, 'FORBIDDEN')) {
    return NOT_OWNER_MESSAGE
  }
  return errorMessage(error)
}

/** 名前・説明の編集（AC-F25-2。決まりは D-02 と同じで、理由は欄の下に出す）。`#general` は説明だけ */
function EditForm({
  channel,
  workspaceId,
  onDone,
}: {
  channel: Channel
  workspaceId: number
  onDone: () => void
}) {
  const queryClient = useQueryClient()
  const [name, setName] = useState(channel.name)
  const [description, setDescription] = useState(channel.description)
  const formErrorId = useId()
  const save = useMutation({
    mutationFn: () =>
      updateChannel(
        channel.conversationId,
        channel.isGeneral ? { description } : { name, description },
      ),
    onSuccess: async () => {
      await refreshChannels(queryClient, workspaceId)
      onDone()
    },
    onError: (error) => {
      if (hasErrorCode(error, 'NOT_FOUND')) {
        void refreshChannels(queryClient, workspaceId)
      }
      if (hasErrorCode(error, 'FORBIDDEN')) {
        void queryClient.invalidateQueries({ queryKey: WORKSPACES_KEY })
      }
    },
  })
  const fields = channelFieldErrors(save.error)
  const formError =
    save.isError && fields.name === undefined && fields.description === undefined
      ? actionErrorMessage(save.error)
      : ''
  const submit = (event: FormEvent) => {
    event.preventDefault()
    save.mutate()
  }
  return (
    <form className={formStyles.form} onSubmit={submit} noValidate>
      {!channel.isGeneral && (
        <TextField
          label="名前"
          hint="1〜50文字。空白・#・@ は使えません。英字は小文字になります"
          autoComplete="off"
          value={name}
          onChange={(event) => setName(event.target.value)}
          error={fields.name}
          describedBy={formError ? formErrorId : undefined}
        />
      )}
      <TextField
        label="説明"
        hint="250文字まで。なくてもかまいません"
        autoComplete="off"
        value={description}
        onChange={(event) => setDescription(event.target.value)}
        error={fields.description}
      />
      <p id={formErrorId} className={formStyles.error} role="alert">
        {formError}
      </p>
      <div className={styles.buttons}>
        <button type="button" className="button" onClick={onDone}>
          やめる
        </button>
        <button type="submit" className="button button-primary" disabled={save.isPending}>
          {save.isPending ? '保存しています…' : '保存'}
        </button>
      </div>
    </form>
  )
}
