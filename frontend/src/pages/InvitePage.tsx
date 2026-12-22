import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, Navigate, useNavigate, useParams } from 'react-router'
import { AuthLayout } from '../components/AuthLayout'
import formStyles from '../components/AuthLayout.module.css'
import { acceptInvite, ApiError, getInvite } from '../lib/api/client'
import { useMe } from '../lib/auth'
import { errorMessage } from '../lib/messages'
import { withNext } from '../lib/nextPath'
import { addWorkspace } from '../lib/workspaces'
import styles from './InvitePage.module.css'

const TITLE = 'ワークスペースへの招待'

const isNotFound = (error: unknown) => error instanceof ApiError && error.code === 'NOT_FOUND'

/** 使えないリンク（期限切れ・無効・でたらめ）。どのワークスペースのものかは出さない（AC-F12-4） */
function Unusable() {
  return (
    <AuthLayout title={TITLE}>
      <p>この招待リンクは使えません。新しいリンクを、オーナーに頼んでください</p>
      <Link className="button" to="/">
        はじめの画面へ
      </Link>
    </AuthLayout>
  )
}

/**
 * S-03 招待（`/invite/:token`。docs/screens.md 4章、F-12）。ログインしていなくても開ける。
 * - ログイン済み：名前・メンバーの数と「参加する」。参加すると `#general` を開く（AC-F12-1）
 * - 未ログイン：同じ内容と「ログインして参加」「登録して参加」。ログイン・登録のあとに、ここへ戻る（AC-F12-2）
 * - 参加済み：そのワークスペースへ移る（AC-F12-3）
 *
 * 参加済みかはログインしている人で変わるので、ログイン・ログアウトのたびに読み直す（lib/auth がキャッシュを消す）。
 * 参加したら、ワークスペースの一覧に足してから開く（一覧を読んだあとに開いた招待でも、読み直しを待たずに開けるように）
 */
export function InvitePage() {
  const { token = '' } = useParams()
  const me = useMe()
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const invite = useQuery({
    queryKey: ['invite', token],
    queryFn: () => getInvite(token),
  })
  const join = useMutation({
    mutationFn: () => acceptInvite(token),
    onSuccess: async (workspace) => {
      // 参加済みかが変わったので、古い「参加する」を残さない（アプリの中で同じリンクを開き直したとき）
      queryClient.removeQueries({ queryKey: ['invite', token] })
      await addWorkspace(queryClient, workspace)
      void navigate(`/w/${workspace.id}/c/${workspace.generalChannelId}`)
    },
  })

  if (isNotFound(invite.error) || isNotFound(join.error)) {
    return <Unusable />
  }
  // 自分の情報か招待を読めなかった（401 のほか）。自分の情報を読めないままでは、参加する・ログインして参加のどちらを出すか決められない
  const failed = me.isError ? me : invite.isError ? invite : null
  if (failed) {
    return (
      <AuthLayout title={TITLE}>
        <p role="alert">{errorMessage(failed.error)}</p>
        <div>
          <button type="button" className="button" onClick={() => void failed.refetch()}>
            もう一度試す
          </button>
        </div>
      </AuthLayout>
    )
  }
  // 自分の情報を読み終えるまでは、ログインしているかで変わる操作（参加する・ログインして参加）を出さない
  if (me.isPending || invite.data === undefined) {
    return (
      <main className={formStyles.page}>
        <output>読み込み中…</output>
      </main>
    )
  }
  const preview = invite.data
  if (preview.joined === true) {
    return <Navigate to={`/w/${preview.workspaceId}`} replace />
  }
  const here = `/invite/${encodeURIComponent(token)}`
  return (
    <AuthLayout title={TITLE}>
      <div className={styles.workspace}>
        <p className={styles.name}>{preview.name}</p>
        <p className={styles.count}>メンバー {preview.memberCount}人</p>
      </div>
      {me.data ? (
        <>
          <p className={formStyles.error} role="alert">
            {join.isError ? errorMessage(join.error) : ''}
          </p>
          <button
            type="button"
            className="button button-primary"
            disabled={join.isPending}
            onClick={() => join.mutate()}
          >
            {join.isPending ? '参加しています…' : '参加する'}
          </button>
        </>
      ) : (
        <div className={styles.actions}>
          <Link className="button button-primary" to={withNext('/login', here)}>
            ログインして参加
          </Link>
          <Link className="button" to={withNext('/signup', here)}>
            登録して参加
          </Link>
        </div>
      )}
    </AuthLayout>
  )
}
