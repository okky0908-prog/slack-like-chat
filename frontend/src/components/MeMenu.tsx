import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router'
import { logout } from '../lib/api/client'
import { SIGN_OUT_MUTATION_KEY, signOut, useMe } from '../lib/auth'
import { errorMessage } from '../lib/messages'
import { Avatar } from './Avatar'
import { MenuButton } from './MenuButton'
import styles from './MenuButton.module.css'

/**
 * 自分のメニュー（docs/screens.md 3.1 の左下と、S-10）。プロフィールの設定・アカウントの設定・ログアウト。
 * ログアウトしたら、戻り先を付けずに S-01 へ移る（S-31 のログアウトと同じ）
 */
export function MeMenu({ className, placement }: { className: string; placement?: 'above' }) {
  const me = useMe().data
  const queryClient = useQueryClient()
  const leave = useMutation({
    mutationKey: SIGN_OUT_MUTATION_KEY,
    mutationFn: logout,
    onSuccess: () => signOut(queryClient, 'logout'),
  })
  if (!me) {
    return null
  }
  return (
    <MenuButton
      className={className}
      listLabel="自分のメニュー"
      placement={placement}
      label={
        <>
          <Avatar displayName={me.displayName} avatarUrl={me.avatarUrl} size={28} />
          <span className={styles.labelText}>{me.displayName}</span>
          <span className="visually-hidden">（自分のメニュー）</span>
          <span aria-hidden="true">▾</span>
        </>
      }
    >
      {(close) => (
        <>
          <li>
            <Link to="/settings/profile" onClick={close}>
              プロフィールの設定
            </Link>
          </li>
          <li>
            <Link to="/settings/account" onClick={close}>
              アカウントの設定
            </Link>
          </li>
          <li>
            <button
              type="button"
              className="link-button"
              disabled={leave.isPending}
              onClick={() => leave.mutate()}
            >
              ログアウト
            </button>
            {leave.isError && (
              <p className={styles.error} role="alert">
                {errorMessage(leave.error)}
              </p>
            )}
          </li>
        </>
      )}
    </MenuButton>
  )
}
