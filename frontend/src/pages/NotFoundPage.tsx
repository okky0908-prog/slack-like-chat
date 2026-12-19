import { Link } from 'react-router'
import { AuthLayout } from '../components/AuthLayout'

/** S-90 見つからない（docs/screens.md）。見る権限がないものも、同じ画面にする */
export function NotFoundPage() {
  return (
    <AuthLayout title="見つかりません">
      <p>見つかりません。削除されたか、見る権限がない可能性があります。</p>
      <Link className="button" to="/">
        はじめの画面へ
      </Link>
    </AuthLayout>
  )
}
