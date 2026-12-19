import { Link, useSearchParams } from 'react-router'
import { AuthLayout } from '../components/AuthLayout'
import { CredentialsForm } from '../components/CredentialsForm'
import { login } from '../lib/api/client'
import { safeNext, withNext } from '../lib/nextPath'

/** S-01 ログイン（docs/screens.md） */
export function LoginPage() {
  const [params] = useSearchParams()
  const next = safeNext(params.get('next'))
  return (
    <AuthLayout title="ログイン">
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
