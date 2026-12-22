import { Link, useSearchParams } from 'react-router'
import { AuthLayout } from '../components/AuthLayout'
import { CredentialsForm } from '../components/CredentialsForm'
import { login } from '../lib/api/client'
import { useTakeSignOutReason } from '../lib/auth'
import { safeNext, withNext } from '../lib/nextPath'

/** S-01 ログイン（docs/screens.md） */
export function LoginPage() {
  const [params] = useSearchParams()
  const next = safeNext(params.get('next'))
  const reason = useTakeSignOutReason()
  return (
    <AuthLayout title="ログイン">
      {reason === 'expired' && <output>ログインが切れました。もう一度ログインしてください</output>}
      {reason === 'withdrawn' && <output>退会しました。ご利用ありがとうございました</output>}
      <CredentialsForm
        submitLabel="ログイン"
        busyLabel="ログイン中…"
        send={login}
        passwordAutoComplete="current-password"
      />
      <p>
        はじめての方は <Link to={withNext('/signup', next)}>新規登録</Link>
      </p>
    </AuthLayout>
  )
}
