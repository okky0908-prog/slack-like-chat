import { Link, useSearchParams } from 'react-router'
import { AuthLayout } from '../components/AuthLayout'
import { CredentialsForm } from '../components/CredentialsForm'
import { signup } from '../lib/api/client'
import { safeNext, withNext } from '../lib/nextPath'

/** S-02 新規登録（docs/screens.md） */
export function SignupPage() {
  const [params] = useSearchParams()
  const next = safeNext(params.get('next'))
  return (
    <AuthLayout title="新規登録">
      <CredentialsForm
        submitLabel="登録"
        busyLabel="登録中…"
        send={signup}
        passwordAutoComplete="new-password"
        usernameHint="4〜20文字の半角英数字と _。あとから変えられません"
        passwordHint="8〜72文字。メールを使わないので、忘れると再設定できません"
      />
      <p>
        登録済みの方は <Link to={withNext('/login', next)}>ログイン</Link>
      </p>
    </AuthLayout>
  )
}
