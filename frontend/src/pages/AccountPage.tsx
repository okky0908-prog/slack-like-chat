import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useId, useRef, useState, type FormEvent } from 'react'
import formStyles from '../components/AuthLayout.module.css'
import { SettingsLayout, SettingsSection } from '../components/SettingsLayout'
import { TextField } from '../components/TextField'
import { ApiError, changePassword, logout, withdraw, type Me } from '../lib/api/client'
import { signOut, useMe } from '../lib/auth'
import { confirmErrorMessage, confirmFieldErrors, errorMessage } from '../lib/messages'
import styles from './AccountPage.module.css'

/** 欄に出さない失敗の文言。欄に出す失敗なら空 */
function formErrorOf(error: unknown, currentField: 'currentPassword' | 'password'): string {
  if (error === null) {
    return ''
  }
  return Object.keys(confirmFieldErrors(error, currentField)).length === 0
    ? confirmErrorMessage(error)
    : ''
}

/**
 * パスワードの変更。今のパスワードの確認の失敗は、ログインの失敗と一緒に数える（AC-F05-5）。
 * 変えたら入力を消す。ほかのブラウザをログアウトできなかったとき（OTHER_SESSIONS_REMAIN）も、パスワードは変わっているので消す
 * （古いパスワードで送り直すと、失敗に数えられるため）
 */
function PasswordForm({ me }: { me: Me }) {
  const formErrorId = useId()
  const currentRef = useRef<HTMLInputElement>(null)
  const nextRef = useRef<HTMLInputElement>(null)
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const clear = () => {
    setCurrent('')
    setNext('')
  }
  const change = useMutation({
    mutationFn: changePassword,
    onSuccess: clear,
    onError: (error) => {
      if (error instanceof ApiError && error.code === 'OTHER_SESSIONS_REMAIN') {
        clear()
        return
      }
      const fields = confirmFieldErrors(error, 'currentPassword')
      if (fields.current) {
        currentRef.current?.focus()
      } else if (fields.next) {
        nextRef.current?.focus()
      }
    },
  })
  const fields = confirmFieldErrors(change.error, 'currentPassword')
  const formError = formErrorOf(change.error, 'currentPassword')
  // 変えたあとに入力し直したら、知らせを消す
  const changed = change.isSuccess && current === '' && next === ''

  const submit = (event: FormEvent) => {
    event.preventDefault()
    change.mutate({ currentPassword: current, newPassword: next })
  }

  return (
    <form className={formStyles.form} onSubmit={submit} noValidate>
      {/* パスワードの管理の機能が、どのユーザーのパスワードかを分かるように */}
      <input
        type="text"
        name="username"
        autoComplete="username"
        value={me.username}
        readOnly
        hidden
      />
      <TextField
        ref={currentRef}
        label="今のパスワード"
        name="currentPassword"
        type="password"
        revealable
        autoComplete="current-password"
        value={current}
        onChange={(e) => setCurrent(e.target.value)}
        error={fields.current}
      />
      <TextField
        ref={nextRef}
        label="新しいパスワード"
        name="newPassword"
        type="password"
        revealable
        autoComplete="new-password"
        value={next}
        onChange={(e) => setNext(e.target.value)}
        hint="8〜72文字"
        error={fields.next}
        describedBy={formError ? formErrorId : undefined}
      />
      <p id={formErrorId} className={formStyles.error} role="alert">
        {formError}
      </p>
      <div className={styles.actions}>
        <button type="submit" className="button button-primary" disabled={change.isPending}>
          {change.isPending ? '変えています…' : 'パスワードを変える'}
        </button>
        {changed && <output>パスワードを変えました。ほかのブラウザはログアウトしました</output>}
      </div>
    </form>
  )
}

/** このブラウザだけをログアウトする（AC-F02-3） */
function LogoutButton() {
  const queryClient = useQueryClient()
  const leave = useMutation({
    mutationFn: logout,
    onSuccess: () => signOut(queryClient, 'logout'),
  })
  return (
    <div className={formStyles.form}>
      <p className={formStyles.error} role="alert">
        {leave.isError ? errorMessage(leave.error) : ''}
      </p>
      <div>
        <button
          type="button"
          className="button"
          disabled={leave.isPending}
          onClick={() => leave.mutate()}
        >
          ログアウト
        </button>
      </div>
    </div>
  )
}

/**
 * 退会。残るものと消えるものを示し、今のパスワードを入れて行う（docs/screens.md S-31）。
 * 退会の前の確認（オーナーのワークスペース・消えるチャンネル）の表示は、ワークスペースの画面を作る段階1 の9本目で足す（API は7本目）
 */
function WithdrawalForm() {
  const queryClient = useQueryClient()
  const formErrorId = useId()
  const passwordRef = useRef<HTMLInputElement>(null)
  const [password, setPassword] = useState('')
  const leave = useMutation({
    mutationFn: withdraw,
    onSuccess: () => signOut(queryClient, 'withdrawn'),
    onError: (error) => {
      if (confirmFieldErrors(error, 'password').current) {
        passwordRef.current?.focus()
      }
    },
  })
  const fields = confirmFieldErrors(leave.error, 'password')
  const formError = formErrorOf(leave.error, 'password')

  const submit = (event: FormEvent) => {
    event.preventDefault()
    leave.mutate(password)
  }

  return (
    <form className={formStyles.form} onSubmit={submit} noValidate>
      <p>
        投稿・添付・リアクションは残り、名前は「退会したユーザー」になります。プロフィール（表示名・ステータス・アバター）は消えます。元に戻せません。
      </p>
      <TextField
        ref={passwordRef}
        label="今のパスワード"
        name="password"
        type="password"
        revealable
        autoComplete="current-password"
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        error={fields.current}
        describedBy={formError ? formErrorId : undefined}
      />
      <p id={formErrorId} className={formStyles.error} role="alert">
        {formError}
      </p>
      <div>
        <button type="submit" className="button button-danger" disabled={leave.isPending}>
          {leave.isPending ? '退会しています…' : '退会する'}
        </button>
      </div>
    </form>
  )
}

/** S-31 アカウントの設定（docs/screens.md）。ログインが要る画面の守りの内側なので、自分の情報は読めている */
export function AccountPage() {
  const me = useMe().data as Me
  return (
    <SettingsLayout title="アカウントの設定">
      <SettingsSection title="パスワードの変更">
        <PasswordForm me={me} />
      </SettingsSection>
      <SettingsSection title="ログアウト">
        <LogoutButton />
      </SettingsSection>
      <SettingsSection title="退会" danger>
        <WithdrawalForm />
      </SettingsSection>
    </SettingsLayout>
  )
}
