import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { useParams } from 'react-router'
import formStyles from '../components/AuthLayout.module.css'
import { Avatar } from '../components/Avatar'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { OnlineMark } from '../components/OnlineMark'
import { PersonDialog } from '../components/PersonDialog'
import personStyles from '../components/PersonDialog.module.css'
import { TextField } from '../components/TextField'
import { WithWorkspaces } from '../components/WithWorkspaces'
import { WorkspaceLayout } from '../components/WorkspaceLayout'
import {
  hasErrorCode,
  kickMember,
  listMembers,
  type Member,
  type Workspace,
} from '../lib/api/client'
import { useMe } from '../lib/auth'
import { membersKey } from '../lib/dms'
import { filterMembers } from '../lib/members'
import { errorMessage, NOT_MEMBER_MESSAGE, NOT_OWNER_MESSAGE } from '../lib/messages'
import { useIsOnline } from '../lib/presence'
import { WORKSPACES_KEY } from '../lib/workspaces'
import { NotFoundPage } from './NotFoundPage'
import styles from './MembersPage.module.css'
import pageStyles from './WorkspacePages.module.css'
import { setTitle } from '../lib/title'

/** S-23 の中身。名前を押すと D-08 */
function MembersScreen({ workspace }: { workspace: Workspace }) {
  const queryClient = useQueryClient()
  const me = useMe().data
  const isOnline = useIsOnline(workspace.id)
  const heading = useRef<HTMLHeadingElement>(null)
  const key = membersKey(workspace.id)
  const members = useQuery({ queryKey: key, queryFn: () => listMembers(workspace.id) })
  const [query, setQuery] = useState('')
  const [target, setTarget] = useState<Member | null>(null)
  const [notice, setNotice] = useState('')
  const [person, setPerson] = useState<Member | null>(null)
  // 見出しへフォーカスを移すとき：画面を移ったとき（docs/screens.md 3.6）と、キックしたあと（押したボタンの行が消えるため）。
  // 描くたびに呼び、どちらかに当たるときだけ移す。キックのあとは、確認を閉じたあと（閉じると、開いたボタンへ戻そうとするため）
  const focusedFor = useRef<number | null>(null)
  const focusAfterKick = useRef(false)
  useEffect(() => {
    if (focusedFor.current !== workspace.id || (focusAfterKick.current && target === null)) {
      focusedFor.current = workspace.id
      focusAfterKick.current = false
      heading.current?.focus()
    }
  })
  useEffect(() => {
    setTitle(`メンバー | ${workspace.name} | Slack風チャット`)
  }, [workspace.name])
  const kick = useMutation({
    mutationFn: (member: Member) => kickMember(workspace.id, member.id),
    onSuccess: async () => {
      // キックすると今の招待リンクも無効になる（F-15）が、S-26 は開くたびにリンクを読み直すので、ここでは一覧だけを読み直す
      await queryClient.invalidateQueries({ queryKey: key })
      focusAfterKick.current = true
      setTarget(null)
    },
    onError: (error) => {
      if (hasErrorCode(error, 'NOT_FOUND')) {
        // 相手が先に退出・退会していた
        setTarget(null)
        setNotice(NOT_MEMBER_MESSAGE)
        void queryClient.invalidateQueries({ queryKey: key })
      } else if (hasErrorCode(error, 'FORBIDDEN')) {
        // 譲渡されて、オーナーでなくなっていた。役割（キックを出すか）とオーナーの印を読み直す
        setTarget(null)
        setNotice(NOT_OWNER_MESSAGE)
        void queryClient.invalidateQueries({ queryKey: WORKSPACES_KEY })
        void queryClient.invalidateQueries({ queryKey: key })
      }
    },
  })
  const owner = workspace.role === 'owner'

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
    body = <p className={pageStyles.muted}>読み込み中…</p>
  } else {
    const shown = filterMembers(members.data, query)
    const total = members.data.length
    body = (
      <>
        <p className={pageStyles.muted}>
          {shown.length === total ? `${total}人` : `${total}人中 ${shown.length}人`}
        </p>
        {shown.length === 0 ? (
          <p>見つかりません</p>
        ) : (
          <ul className={styles.list} aria-label="メンバー一覧">
            {shown.map((m) => (
              <li key={m.id} className={styles.row}>
                <Avatar displayName={m.displayName} avatarUrl={m.avatarUrl} />
                <div className={styles.who}>
                  <p>
                    <OnlineMark online={isOnline(m.id)} />
                    <button
                      type="button"
                      className={personStyles.nameButton}
                      data-testid="member-name"
                      onClick={() => setPerson(m)}
                    >
                      {m.displayName}
                    </button>{' '}
                    <span className={pageStyles.muted}>@{m.username}</span>
                    {m.role === 'owner' && <span className={styles.badge}>オーナー</span>}
                  </p>
                  {m.statusText && <p className={pageStyles.muted}>{m.statusText}</p>}
                </div>
                {owner && m.id !== me?.id && (
                  <button
                    type="button"
                    className="button"
                    aria-label={`${m.displayName} をキック`}
                    onClick={() => {
                      // 断られて閉じたときの失敗を、次の確認へ持ち越さない
                      kick.reset()
                      setNotice('')
                      setTarget(m)
                    }}
                  >
                    キック
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </>
    )
  }

  return (
    <>
      <header className={pageStyles.head}>
        <h1 ref={heading} tabIndex={-1}>
          メンバー
        </h1>
      </header>
      <div className={styles.body}>
        {notice && (
          <p className={formStyles.error} role="alert">
            {notice}
          </p>
        )}
        <TextField
          label="絞り込み"
          hint="表示名かユーザーID の一部"
          type="search"
          autoComplete="off"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        {body}
      </div>
      {person && (
        <PersonDialog workspaceId={workspace.id} person={person} onClose={() => setPerson(null)} />
      )}
      {target && (
        <ConfirmDialog
          title="メンバーをキックする"
          actionLabel="キックする"
          pendingLabel="キックしています…"
          danger
          pending={kick.isPending}
          error={kick.isError ? errorMessage(kick.error) : ''}
          onConfirm={() => kick.mutate(target)}
          onClose={() => {
            kick.reset()
            setTarget(null)
          }}
        >
          <p>
            {target.displayName}{' '}
            さんは、すぐにこのワークスペースを見られなくなります。今の招待リンクも使えなくなります。新しいリンクを発行すれば、また招待できます。
          </p>
        </ConfirmDialog>
      )}
    </>
  )
}

/** S-23 メンバー一覧（`/w/:workspaceId/members`、F-14・F-15）。参加していないワークスペースは S-90 */
export function MembersPage() {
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
            <MembersScreen workspace={workspace} />
          </WorkspaceLayout>
        )
      }}
    </WithWorkspaces>
  )
}
