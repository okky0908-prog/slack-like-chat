import { useMutation, useQueryClient } from '@tanstack/react-query'
import { AuthLayout } from '../components/AuthLayout'
import { logout } from '../lib/api/client'
import { setMe, useMe } from '../lib/auth'
import { errorMessage } from '../lib/messages'

/**
 * 仮のトップ。ログインしたことが分かるだけの画面で、S-10（ワークスペースなしの案内）ができたら置き換える（段階1 の9本目）。
 * ログアウトは、本来は S-31 とワークスペースの枠のメニューに置く（6本目・9本目）
 */
export function HomePage() {
  const queryClient = useQueryClient()
  const me = useMe().data
  const signOut = useMutation({
    mutationFn: logout,
    onSuccess: () => setMe(queryClient, null),
  })
  return (
    <AuthLayout title="Slack風チャット">
      <p>{me?.displayName} さんでログインしています</p>
      {signOut.isError && <p role="alert">{errorMessage(signOut.error)}</p>}
      <button
        type="button"
        className="button"
        disabled={signOut.isPending}
        onClick={() => signOut.mutate()}
      >
        ログアウト
      </button>
    </AuthLayout>
  )
}
