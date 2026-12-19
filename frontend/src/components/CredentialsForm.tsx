import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useId, useRef, useState, type FormEvent } from 'react'
import { ApiError, type Credentials, type Me } from '../lib/api/client'
import { setMe } from '../lib/auth'
import { errorMessage, fieldErrorMessage } from '../lib/messages'
import styles from './AuthLayout.module.css'
import { TextField } from './TextField'

interface Props {
  submitLabel: string
  busyLabel: string
  send: (input: Credentials) => Promise<Me>
  /** パスワードの入力の補助（ブラウザの保存・自動入力） */
  passwordAutoComplete: 'current-password' | 'new-password'
  usernameHint?: string
  passwordHint?: string
}

/** 入力の違反のうち、項目に出すもの。使われているユーザーID も、ユーザーID の欄に出す */
function fieldErrors(error: unknown): Record<string, string> {
  if (!(error instanceof ApiError)) {
    return {}
  }
  if (error.code === 'USERNAME_TAKEN') {
    return { username: 'このユーザーID は使われています' }
  }
  if (error.code !== 'VALIDATION_ERROR') {
    return {}
  }
  return Object.fromEntries(
    error.fieldErrors.map((e) => [e.field, fieldErrorMessage(e.field, e.code)]),
  )
}

/**
 * ログイン（S-01）と登録（S-02）の入力。成功したら自分の情報を入れ替え、移る先は画面の守り（components/MeGate の GuestOnly）が決める
 *
 * - 項目ごとの違反は、その欄に出し、最初の違反の欄にフォーカスを移す
 * - そのほかの失敗（ログインの失敗・止めている・通信の失敗）は、ボタンの上にまとめて出し、パスワードの欄の説明にも加える
 */
export function CredentialsForm(props: Props) {
  const queryClient = useQueryClient()
  const formErrorId = useId()
  const usernameRef = useRef<HTMLInputElement>(null)
  const passwordRef = useRef<HTMLInputElement>(null)
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const mutation = useMutation({
    mutationFn: props.send,
    onSuccess: (me) => setMe(queryClient, me),
    onError: (error) => {
      const fields = fieldErrors(error)
      if (fields.username) {
        usernameRef.current?.focus()
      } else if (fields.password) {
        passwordRef.current?.focus()
      }
    },
  })
  const fields = fieldErrors(mutation.error)
  const formError =
    mutation.isError && Object.keys(fields).length === 0 ? errorMessage(mutation.error) : ''

  const submit = (event: FormEvent) => {
    event.preventDefault()
    mutation.mutate({ username, password })
  }

  return (
    <form className={styles.form} onSubmit={submit} noValidate>
      <TextField
        ref={usernameRef}
        label="ユーザーID"
        name="username"
        autoComplete="username"
        value={username}
        onChange={(e) => setUsername(e.target.value)}
        hint={props.usernameHint}
        error={fields.username}
      />
      <TextField
        ref={passwordRef}
        label="パスワード"
        name="password"
        type="password"
        revealable
        autoComplete={props.passwordAutoComplete}
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        hint={props.passwordHint}
        error={fields.password}
        describedBy={formError ? formErrorId : undefined}
      />
      <p id={formErrorId} className={styles.error} role="alert">
        {formError}
      </p>
      <button
        type="submit"
        className="button button-primary button-wide"
        disabled={mutation.isPending}
      >
        {mutation.isPending ? props.busyLabel : props.submitLabel}
      </button>
    </form>
  )
}
