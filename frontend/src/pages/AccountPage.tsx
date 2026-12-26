import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useId, useRef, useState, type FormEvent } from 'react'
import { Link } from 'react-router'
import formStyles from '../components/AuthLayout.module.css'
import { SettingsLayout, SettingsSection } from '../components/SettingsLayout'
import { TextField } from '../components/TextField'
import {
  ApiError,
  changePassword,
  getWithdrawalCheck,
  logout,
  withdraw,
  type Me,
} from '../lib/api/client'
import { SIGN_OUT_MUTATION_KEY, signOut, useMe } from '../lib/auth'
import { channelLabel } from '../lib/channels'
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
    mutationKey: SIGN_OUT_MUTATION_KEY,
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

const WITHDRAWAL_CHECK_KEY = ['withdrawalCheck'] as const

/** 退会の前の確認（AC-F04-4）。オーナーのワークスペースがあれば、その一覧と S-26 へのリンクを出す */
function OwnedWorkspaces({ check }: { check: ReturnType<typeof useWithdrawalCheck> }) {
  if (check.isError) {
    return (
      <div className={styles.notice}>
        <p className={formStyles.error}>{errorMessage(check.error)}</p>
        <div>
          <button type="button" className="button" onClick={() => void check.refetch()}>
            もう一度試す
          </button>
        </div>
      </div>
    )
  }
  const owned = check.data?.ownedWorkspaces ?? []
  if (owned.length === 0) {
    return null
  }
  return (
    <div className={styles.notice}>
      <p>
        オーナーのワークスペースがあるため、退会できません。先に、ワークスペースの設定でオーナーを譲渡するか、ワークスペースを削除してください
      </p>
      <ul>
        {owned.map((w) => (
          <li key={w.id}>
            <Link to={`/w/${w.id}/settings`}>{w.name}</Link>
          </li>
        ))}
      </ul>
    </div>
  )
}

/**
 * 退会で消える、自分だけが参加しているプライベートチャンネル（AC-F22-4。docs/screens.md S-31）。
 * 知らせるだけで、退会は止めない。消えたあとは見られないので、リンクにはしない
 */
function VanishingChannels({ check }: { check: ReturnType<typeof useWithdrawalCheck> }) {
  const channels = check.data?.vanishingChannels ?? []
  if (channels.length === 0) {
    return null
  }
  return (
    <div className={styles.notice}>
      <p>次のプライベートチャンネルは、参加しているのがあなただけなので、退会すると消えます</p>
      <ul aria-label="退会で消えるチャンネル">
        {channels.map((c) => (
          <li key={c.conversationId}>
            {channelLabel({ name: c.name, isPrivate: true })}（{c.workspaceName}）
          </li>
        ))}
      </ul>
    </div>
  )
}

function useWithdrawalCheck() {
  return useQuery({ queryKey: WITHDRAWAL_CHECK_KEY, queryFn: getWithdrawalCheck })
}

/**
 * 退会。残るものと消えるものを示し、今のパスワードを入れて行う（docs/screens.md S-31）。
 * 退会の前の確認を読み終え、オーナーのワークスペースがないときだけ、退会のボタンを押せる。
 * 確かめたあとにオーナーになっていて断られた（409）ら、確認を読み直す（一覧を出し、ボタンを押せなくする）。
 * 確認を読めない間も、押せなくする
 */
function WithdrawalForm() {
  const queryClient = useQueryClient()
  const check = useWithdrawalCheck()
  // 読み直しに失敗している間も押せなくする（断られたあとの読み直しの失敗で、古い「オーナーなし」のまま押せてしまうため）
  const blocked = check.isError || check.data === undefined || check.data.ownedWorkspaces.length > 0
  const formErrorId = useId()
  const passwordRef = useRef<HTMLInputElement>(null)
  const [password, setPassword] = useState('')
  const leave = useMutation({
    mutationKey: SIGN_OUT_MUTATION_KEY,
    mutationFn: withdraw,
    onSuccess: () => signOut(queryClient, 'withdrawn'),
    onError: (error) => {
      if (confirmFieldErrors(error, 'password').current) {
        passwordRef.current?.focus()
      }
      if (error instanceof ApiError && error.code === 'OWNER_MUST_TRANSFER') {
        void queryClient.invalidateQueries({ queryKey: WITHDRAWAL_CHECK_KEY })
      }
    },
  })
  const fields = confirmFieldErrors(leave.error, 'password')
  // オーナーのままで断られたときの理由は、読み直した確認の一覧と一緒に出す。一覧を出せない（読み直しに失敗した）ときだけ、ボタンの上に出す
  const ownerRefused = leave.error instanceof ApiError && leave.error.code === 'OWNER_MUST_TRANSFER'
  const formError = ownerRefused
    ? check.isError
      ? 'オーナーのワークスペースがあるため、退会できませんでした'
      : ''
    : formErrorOf(leave.error, 'password')

  const submit = (event: FormEvent) => {
    event.preventDefault()
    leave.mutate(password)
  }

  return (
    <form className={formStyles.form} onSubmit={submit} noValidate>
      <p>
        投稿・添付・リアクションは残り、名前は「退会したユーザー」になります。プロフィール（表示名・ステータス・アバター）は消えます。元に戻せません。
      </p>
      <OwnedWorkspaces check={check} />
      <VanishingChannels check={check} />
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
        <button
          type="submit"
          className="button button-danger"
          disabled={leave.isPending || blocked}
        >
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
