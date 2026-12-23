import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { useNavigate, useParams } from 'react-router'
import formStyles from '../components/AuthLayout.module.css'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { SettingsSection } from '../components/SettingsLayout'
import { TextField } from '../components/TextField'
import { WithWorkspaces } from '../components/WithWorkspaces'
import { WorkspaceLayout } from '../components/WorkspaceLayout'
import {
  ApiError,
  deleteWorkspace,
  getWorkspaceInvite,
  leaveWorkspace,
  listMembers,
  reissueInvite,
  renameWorkspace,
  revokeInvite,
  transferOwnership,
  type Workspace,
  type WorkspaceInvite,
} from '../lib/api/client'
import { useMe } from '../lib/auth'
import { formatDateTime } from '../lib/datetime'
import { errorMessage, fieldErrorMessage } from '../lib/messages'
import { removeWorkspace, replaceWorkspace, WORKSPACES_KEY } from '../lib/workspaces'
import { NotFoundPage } from './NotFoundPage'
import pageStyles from './WorkspacePages.module.css'
import styles from './WorkspaceSettingsPage.module.css'

/** 自分の役割が変わって断られたとき（403・409）に、理由を出して一覧を読み直す */
type OnRefused = (message: string) => void

const NOT_OWNER_MESSAGE = 'オーナーではなくなったため、できませんでした'

function hasCode(error: unknown, ...codes: string[]) {
  return error instanceof ApiError && codes.includes(error.code)
}

/** 名前の欄の理由。名前のほかの失敗なら undefined */
function nameError(error: unknown): string | undefined {
  if (!(error instanceof ApiError) || error.code !== 'VALIDATION_ERROR') {
    return undefined
  }
  const field = error.fieldErrors.find((e) => e.field === 'name')
  return field && fieldErrorMessage('workspaceName', field.code)
}

/** 名前（オーナーは変えられる。メンバーは見るだけ。AC-F16-1・AC-F16-6） */
function NameSection({ workspace, onRefused }: { workspace: Workspace; onRefused: OnRefused }) {
  const queryClient = useQueryClient()
  const [name, setName] = useState(workspace.name)
  const [saved, setSaved] = useState(false)
  const rename = useMutation({
    mutationFn: (value: string) => renameWorkspace(workspace.id, value),
    onSuccess: async (renamed) => {
      await replaceWorkspace(queryClient, renamed)
      setName(renamed.name)
      setSaved(true)
    },
    onError: (error) => {
      if (hasCode(error, 'FORBIDDEN')) {
        onRefused(NOT_OWNER_MESSAGE)
      }
    },
  })
  if (workspace.role !== 'owner') {
    return (
      <SettingsSection title="名前">
        <p>{workspace.name}</p>
      </SettingsSection>
    )
  }
  const fieldError = nameError(rename.error)
  const formError =
    rename.isError && fieldError === undefined && !hasCode(rename.error, 'FORBIDDEN')
      ? errorMessage(rename.error)
      : ''
  const submit = (event: FormEvent) => {
    event.preventDefault()
    setSaved(false)
    rename.mutate(name)
  }
  return (
    <SettingsSection title="名前">
      <form className={formStyles.form} onSubmit={submit} noValidate>
        <TextField
          label="名前"
          hint="1〜50文字"
          autoComplete="off"
          value={name}
          onChange={(event) => {
            setName(event.target.value)
            setSaved(false)
          }}
          error={fieldError}
        />
        {formError && (
          <p className={formStyles.error} role="alert">
            {formError}
          </p>
        )}
        <div className={styles.actions}>
          <button type="submit" className="button button-primary" disabled={rename.isPending}>
            {rename.isPending ? '保存しています…' : '保存'}
          </button>
          <output>{saved ? '保存しました' : ''}</output>
        </div>
      </form>
    </SettingsSection>
  )
}

/** 招待リンクの URL。画面と同じ場所（オリジン）の `/invite/<token>` */
function inviteUrl(invite: WorkspaceInvite) {
  return `${window.location.origin}/invite/${invite.token}`
}

type InviteConfirm = 'reissue' | 'revoke' | null

/** 招待リンク（オーナーだけ。AC-F11-1・AC-F11-3） */
function InviteSection({ workspace, onRefused }: { workspace: Workspace; onRefused: OnRefused }) {
  const queryClient = useQueryClient()
  const key = ['workspaceInvite', workspace.id]
  const invite = useQuery({ queryKey: key, queryFn: () => getWorkspaceInvite(workspace.id) })
  const [confirm, setConfirm] = useState<InviteConfirm>(null)
  const [copied, setCopied] = useState('')
  const onError = (error: unknown) => {
    if (hasCode(error, 'FORBIDDEN')) {
      setConfirm(null)
      onRefused(NOT_OWNER_MESSAGE)
    }
  }
  const issue = useMutation({
    mutationFn: () => reissueInvite(workspace.id),
    onSuccess: (issued) => {
      queryClient.setQueryData(key, issued)
      setConfirm(null)
      setCopied('')
    },
    onError,
  })
  const revoke = useMutation({
    mutationFn: () => revokeInvite(workspace.id),
    onSuccess: () => {
      queryClient.setQueryData(key, null)
      setConfirm(null)
      setCopied('')
    },
    onError,
  })
  const copy = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url)
      setCopied('コピーしました')
    } catch {
      setCopied('コピーできませんでした。リンクを選んでコピーしてください')
    }
  }

  let body
  if (invite.isError) {
    body = (
      <>
        <p className={formStyles.error} role="alert">
          {errorMessage(invite.error)}
        </p>
        <button type="button" className="button" onClick={() => void invite.refetch()}>
          もう一度試す
        </button>
      </>
    )
  } else if (invite.data === undefined) {
    body = <p className={pageStyles.muted}>読み込み中…</p>
  } else if (invite.data === null) {
    body = (
      <>
        <p>招待リンクはありません</p>
        {issue.isError && !confirm && (
          <p className={formStyles.error} role="alert">
            {errorMessage(issue.error)}
          </p>
        )}
        <div className={styles.actions}>
          <button
            type="button"
            className="button button-primary"
            disabled={issue.isPending}
            onClick={() => issue.mutate()}
          >
            {issue.isPending ? '発行しています…' : '発行する'}
          </button>
        </div>
      </>
    )
  } else {
    const url = inviteUrl(invite.data)
    body = (
      <>
        <TextField
          label="招待リンク"
          readOnly
          value={url}
          onFocus={(event) => event.target.select()}
        />
        <p>期限：{formatDateTime(invite.data.expiresAt)} まで</p>
        <div className={styles.actions}>
          <button type="button" className="button button-primary" onClick={() => void copy(url)}>
            コピー
          </button>
          <button type="button" className="button" onClick={() => setConfirm('reissue')}>
            発行し直す
          </button>
          <button type="button" className="button" onClick={() => setConfirm('revoke')}>
            無効にする
          </button>
          <output>{copied}</output>
        </div>
      </>
    )
  }
  const action = confirm === 'reissue' ? issue : revoke
  return (
    <SettingsSection title="招待リンク">
      <p className={pageStyles.muted}>
        リンクを知っている人は、だれでも参加できます。期限は7日です
      </p>
      {body}
      {confirm && (
        <ConfirmDialog
          title={confirm === 'reissue' ? '招待リンクを発行し直す' : '招待リンクを無効にする'}
          actionLabel={confirm === 'reissue' ? '発行し直す' : '無効にする'}
          pendingLabel={confirm === 'reissue' ? '発行し直しています…' : '無効にしています…'}
          pending={action.isPending}
          error={action.isError ? errorMessage(action.error) : ''}
          onConfirm={() => action.mutate()}
          onClose={() => {
            action.reset()
            setConfirm(null)
          }}
        >
          <p>前のリンクは使えなくなります。</p>
        </ConfirmDialog>
      )}
    </SettingsSection>
  )
}

/** オーナーの譲渡（オーナーだけ。AC-F16-3） */
function TransferSection({ workspace, onRefused }: { workspace: Workspace; onRefused: OnRefused }) {
  const queryClient = useQueryClient()
  const me = useMe().data
  const members = useQuery({
    queryKey: ['members', workspace.id],
    queryFn: () => listMembers(workspace.id),
  })
  const [targetId, setTargetId] = useState('')
  const [selectError, setSelectError] = useState('')
  const [confirming, setConfirming] = useState(false)
  const [gone, setGone] = useState('')
  const selectId = useId()
  const errorId = useId()
  const transfer = useMutation({
    mutationFn: (userId: number) => transferOwnership(workspace.id, userId),
    onSuccess: async () => {
      // 自分はメンバーになったので、先に一覧へ書いてから読み直す（読み直しに失敗しても、オーナーの画面のまま残さない）
      await replaceWorkspace(queryClient, { ...workspace, role: 'member' })
      setConfirming(false)
      void queryClient.invalidateQueries({ queryKey: WORKSPACES_KEY })
    },
    onError: (error) => {
      if (hasCode(error, 'NOT_FOUND')) {
        // 相手が退出・退会・キックされた（AC-F16-5）。選び直してもらう
        setConfirming(false)
        setTargetId('')
        setGone('その人はもうメンバーではありません')
        void members.refetch()
      } else if (hasCode(error, 'FORBIDDEN')) {
        setConfirming(false)
        onRefused(NOT_OWNER_MESSAGE)
      }
    },
  })
  const candidates = (members.data ?? []).filter((m) => m.id !== me?.id)
  const target = candidates.find((m) => String(m.id) === targetId)

  let body
  if (members.isError) {
    body = (
      <>
        <p className={formStyles.error} role="alert">
          {errorMessage(members.error)}
        </p>
        <button type="button" className="button" onClick={() => void members.refetch()}>
          もう一度試す
        </button>
      </>
    )
  } else if (members.data === undefined) {
    body = <p className={pageStyles.muted}>読み込み中…</p>
  } else if (candidates.length === 0) {
    body = <p>ほかのメンバーがいません。招待してから譲渡できます</p>
  } else {
    body = (
      <>
        <div className={formStyles.field}>
          <label htmlFor={selectId}>新しいオーナー</label>
          <select
            id={selectId}
            value={targetId}
            aria-invalid={selectError ? true : undefined}
            aria-describedby={selectError ? errorId : undefined}
            onChange={(event) => {
              setTargetId(event.target.value)
              setSelectError('')
            }}
          >
            <option value="">選んでください</option>
            {candidates.map((m) => (
              <option key={m.id} value={m.id}>
                {m.displayName}（@{m.username}）
              </option>
            ))}
          </select>
          {selectError && (
            <p id={errorId} className={formStyles.error}>
              {selectError}
            </p>
          )}
        </div>
        <div className={styles.actions}>
          <button
            type="button"
            className="button"
            onClick={() => {
              setGone('')
              if (target) {
                setConfirming(true)
              } else {
                setSelectError('相手を選んでください')
              }
            }}
          >
            譲渡する
          </button>
        </div>
      </>
    )
  }
  return (
    <SettingsSection title="オーナーの譲渡">
      {gone && (
        <p className={formStyles.error} role="alert">
          {gone}
        </p>
      )}
      {body}
      {confirming && target && (
        <ConfirmDialog
          title="オーナーを譲渡する"
          actionLabel="譲渡する"
          pendingLabel="譲渡しています…"
          pending={transfer.isPending}
          error={transfer.isError ? errorMessage(transfer.error) : ''}
          onConfirm={() => transfer.mutate(target.id)}
          onClose={() => {
            transfer.reset()
            setConfirming(false)
          }}
        >
          <p>
            {target.displayName}{' '}
            さんがオーナーになり、自分はメンバーになります。戻すには、相手からの譲渡が要ります。
          </p>
        </ConfirmDialog>
      )}
    </SettingsSection>
  )
}

const OWNER_CANNOT_LEAVE =
  'オーナーは退出できません。先に譲渡するか、ワークスペースを削除してください'

/** 退出（オーナーは、先に譲渡か削除を。AC-F16-4） */
function LeaveSection({ workspace, onRefused }: { workspace: Workspace; onRefused: OnRefused }) {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const [confirming, setConfirming] = useState(false)
  const leave = useMutation({
    mutationFn: () => leaveWorkspace(workspace.id),
    onSuccess: async () => {
      // 先に一覧から除く（除く前にトップへ移ると、まだ一覧にあるこのワークスペースへ戻ってしまう）
      await removeWorkspace(queryClient, workspace.id)
      void navigate('/', { replace: true })
    },
    onError: (error) => {
      if (hasCode(error, 'OWNER_MUST_TRANSFER')) {
        // 退出の前に譲渡された（AC-F16-5）
        setConfirming(false)
        onRefused('オーナーになっているため、退出できませんでした')
      }
    },
  })
  return (
    <SettingsSection title="退出">
      {workspace.role === 'owner' ? (
        <p>{OWNER_CANNOT_LEAVE}</p>
      ) : (
        <div className={styles.actions}>
          <button type="button" className="button" onClick={() => setConfirming(true)}>
            退出する
          </button>
        </div>
      )}
      {confirming && (
        <ConfirmDialog
          title="ワークスペースから退出する"
          actionLabel="退出する"
          pendingLabel="退出しています…"
          pending={leave.isPending}
          error={leave.isError ? errorMessage(leave.error) : ''}
          onConfirm={() => leave.mutate()}
          onClose={() => {
            leave.reset()
            setConfirming(false)
          }}
        >
          <p>
            {workspace.name}{' '}
            のチャンネルと投稿が見られなくなります。戻るには、招待リンクが要ります。
          </p>
        </ConfirmDialog>
      )}
    </SettingsSection>
  )
}

/** 削除（オーナーだけ。名前を入れて確かめる。AC-F16-2） */
function DeleteSection({ workspace, onRefused }: { workspace: Workspace; onRefused: OnRefused }) {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const [name, setName] = useState('')
  const remove = useMutation({
    mutationFn: (value: string) => deleteWorkspace(workspace.id, value),
    onSuccess: async () => {
      await removeWorkspace(queryClient, workspace.id)
      void navigate('/', { replace: true })
    },
    onError: (error) => {
      if (hasCode(error, 'FORBIDDEN')) {
        onRefused(NOT_OWNER_MESSAGE)
      }
    },
  })
  const fieldError = nameError(remove.error)
  const formError =
    remove.isError && fieldError === undefined && !hasCode(remove.error, 'FORBIDDEN')
      ? errorMessage(remove.error)
      : ''
  const submit = (event: FormEvent) => {
    event.preventDefault()
    remove.mutate(name)
  }
  return (
    <SettingsSection title="削除" danger>
      <p>
        チャンネル・投稿・添付がすべて消え、元に戻せません。確かめのため、ワークスペースの名前を入れてください
      </p>
      <form className={formStyles.form} onSubmit={submit} noValidate>
        <TextField
          label="ワークスペースの名前"
          autoComplete="off"
          value={name}
          onChange={(event) => setName(event.target.value)}
          error={fieldError}
        />
        {formError && (
          <p className={formStyles.error} role="alert">
            {formError}
          </p>
        )}
        <div className={styles.actions}>
          <button type="submit" className="button button-danger" disabled={remove.isPending}>
            {remove.isPending ? '削除しています…' : '削除する'}
          </button>
        </div>
      </form>
    </SettingsSection>
  )
}

/** S-26 の中身。区切りは、役割で出し分ける（docs/screens.md S-26） */
function SettingsScreen({ workspace }: { workspace: Workspace }) {
  const queryClient = useQueryClient()
  const heading = useRef<HTMLHeadingElement>(null)
  const [notice, setNotice] = useState('')
  // 画面を移ったら、見出しへフォーカスを移す（docs/screens.md 3.6）。役割が変わったとき（譲渡など）も、
  // 押したボタンの区切りごと消えるので、見出しへ移す。描くたびに呼ぶが、移すのはワークスペースか役割が変わったときだけ
  const focusedFor = useRef('')
  useEffect(() => {
    const key = `${workspace.id}:${workspace.role}`
    if (focusedFor.current !== key) {
      focusedFor.current = key
      heading.current?.focus()
    }
  })
  useEffect(() => {
    document.title = `ワークスペースの設定 | ${workspace.name} | Slack風チャット`
  }, [workspace.name])
  const onRefused: OnRefused = (message) => {
    setNotice(message)
    void queryClient.invalidateQueries({ queryKey: WORKSPACES_KEY })
  }
  const owner = workspace.role === 'owner'
  return (
    <>
      <header className={pageStyles.head}>
        <h1 ref={heading} tabIndex={-1}>
          ワークスペースの設定
        </h1>
      </header>
      <div className={styles.body}>
        {notice && (
          <p className={formStyles.error} role="alert">
            {notice}
          </p>
        )}
        <NameSection key={`name-${workspace.role}`} workspace={workspace} onRefused={onRefused} />
        {owner && <InviteSection workspace={workspace} onRefused={onRefused} />}
        {owner && <TransferSection workspace={workspace} onRefused={onRefused} />}
        <LeaveSection workspace={workspace} onRefused={onRefused} />
        {owner && <DeleteSection workspace={workspace} onRefused={onRefused} />}
      </div>
    </>
  )
}

/** S-26 ワークスペースの設定（`/w/:workspaceId/settings`）。参加していないワークスペースは S-90 */
export function WorkspaceSettingsPage() {
  const { workspaceId } = useParams()
  return (
    <WithWorkspaces>
      {(workspaces) => {
        const workspace = workspaces.find((w) => String(w.id) === workspaceId)
        if (!workspace) {
          return <NotFoundPage />
        }
        return (
          <WorkspaceLayout workspace={workspace} workspaces={workspaces}>
            <SettingsScreen workspace={workspace} />
          </WorkspaceLayout>
        )
      }}
    </WithWorkspaces>
  )
}
