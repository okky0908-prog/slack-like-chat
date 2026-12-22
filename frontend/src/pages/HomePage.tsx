import { Link } from 'react-router'
import { AuthLayout } from '../components/AuthLayout'
import { useMe } from '../lib/auth'

/**
 * 仮のトップ。ログインしたことが分かるだけの画面で、S-10（ワークスペースなしの案内）ができたら置き換える（段階1 の9本目）。
 * 設定へのリンクは、本来はワークスペースの枠の自分のメニューに置く（9本目）。ログアウトは S-31 にある
 */
export function HomePage() {
  const me = useMe().data
  return (
    <AuthLayout title="Slack風チャット">
      <p>{me?.displayName} さんでログインしています</p>
      <ul>
        <li>
          <Link to="/settings/profile">プロフィールの設定</Link>
        </li>
        <li>
          <Link to="/settings/account">アカウントの設定</Link>
        </li>
      </ul>
    </AuthLayout>
  )
}
