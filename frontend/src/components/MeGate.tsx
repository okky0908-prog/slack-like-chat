import { Navigate, Outlet, useLocation } from 'react-router'
import { ApiError } from '../lib/api/client'
import { useMe, useSignOutReason } from '../lib/auth'
import { errorMessage } from '../lib/messages'
import { safeNext, withNext } from '../lib/nextPath'
import { AuthLayout } from './AuthLayout'
import styles from './AuthLayout.module.css'
import { RealtimeConnection } from './RealtimeConnection'

/** 自分の情報を読んでいる間と、読めなかったとき。読めなければ、もう一度試せる。Redis の全停止（503）は全面で案内する（N-35） */
function Pending() {
  const me = useMe()
  if (me.error instanceof ApiError && me.error.code === 'UNAVAILABLE') {
    return (
      <AuthLayout title="ただいま利用できません">
        <p role="alert">少し時間をおいて、もう一度試してください。書いた投稿は失われていません。</p>
        <button type="button" className="button" onClick={() => void me.refetch()}>
          もう一度試す
        </button>
      </AuthLayout>
    )
  }
  if (me.isError) {
    return (
      <main className={styles.page}>
        <div className={styles.card}>
          <p role="alert">{errorMessage(me.error)}</p>
          <button type="button" className="button" onClick={() => void me.refetch()}>
            もう一度試す
          </button>
        </div>
      </main>
    )
  }
  return (
    <main className={styles.page}>
      <output>読み込み中…</output>
    </main>
  )
}

/**
 * ログインが要る画面の守り（docs/screens.md 2.1）。ログインしていなければ、今の画面を戻り先に覚えて S-01 へ移る。
 * 使っている途中でログインが切れたとき（lib/auth の useSignOutOnUnauthorized）も、ここで S-01 へ移る（AC-F02-4）。
 * 自分でログアウトした・退会したときは、戻り先を付けない。ログインしている間だけ、WebSocket をつなぐ
 */
export function RequireAuth() {
  const me = useMe()
  const reason = useSignOutReason()
  const location = useLocation()
  if (me.data === undefined) {
    return <Pending />
  }
  if (me.data === null) {
    const remember = reason === null || reason === 'expired'
    return (
      <Navigate
        to={remember ? withNext('/login', location.pathname + location.search) : '/login'}
        replace
      />
    )
  }
  // 別の人に替わったら、つなぎ直す
  return (
    <RealtimeConnection key={me.data.id}>
      <Outlet />
    </RealtimeConnection>
  )
}

/** ログインしていない人だけの画面（S-01・S-02）。ログイン済みなら、戻り先（なければトップ）へ移る */
export function GuestOnly() {
  const me = useMe()
  const location = useLocation()
  if (me.data === undefined) {
    return <Pending />
  }
  if (me.data !== null) {
    return <Navigate to={safeNext(new URLSearchParams(location.search).get('next'))} replace />
  }
  return <Outlet />
}
