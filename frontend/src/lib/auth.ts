import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { ApiError, getMe, setUnauthorizedHandler, type Me } from './api/client'

/** 自分の情報のキャッシュのキー。ログインしていなければ値は null */
export const ME_KEY = ['me'] as const

/** 使っている途中でログインが切れたか。S-01 で「もう一度ログインしてください」を出すために覚えておく */
// ['me'] の下に置くと、['me'] を取り直すときに巻き込まれて false に戻るので、別の名前にする
const EXPIRED_KEY = ['loginExpired'] as const

/** 自分の情報。ログインしていない（401）なら null。それ以外の失敗は、そのまま失敗にする */
async function fetchMe(): Promise<Me | null> {
  try {
    return await getMe()
  } catch (error) {
    if (error instanceof ApiError && error.code === 'UNAUTHENTICATED') {
      return null
    }
    throw error
  }
}

export function useMe() {
  return useQuery({ queryKey: ME_KEY, queryFn: fetchMe, staleTime: Infinity })
}

/** ログインした・ログアウトしたときに、自分の情報を入れ替える */
export function setMe(queryClient: QueryClient, me: Me | null) {
  queryClient.setQueryData(EXPIRED_KEY, false)
  queryClient.setQueryData(ME_KEY, me)
}

/** 使っている途中でログインが切れて、ログアウトの状態になったか（自分でログアウトしたときは false） */
export function useLoginExpired(): boolean {
  // 値の変化を見張る。消さない・取り直さない設定は useSignOutOnUnauthorized が付ける
  // （見張る人のいないキャッシュは既定の5分で消され、案内も消えてしまうため）
  const expired = useQuery({ queryKey: EXPIRED_KEY, queryFn: () => false, initialData: false })
  return expired.data
}

/**
 * 使っている途中で API が 401 になったら（別のブラウザでパスワードを変えた、期限が切れた など）、ログアウトの状態にする。
 * ログインが要る画面の守り（components/MeGate の RequireAuth）が、元の画面を覚えて S-01 へ移す（AC-F02-4）。
 * S-01 では「もう一度ログインしてください」を出す（docs/screens.md 3.5）
 */
export function useSignOutOnUnauthorized() {
  const queryClient = useQueryClient()
  useEffect(() => {
    // 案内の状態は、作った時点から消さない（S-01 が開いて見張り始めるより前に消されないように）
    queryClient.setQueryDefaults(EXPIRED_KEY, { gcTime: Infinity, staleTime: Infinity })
    setUnauthorizedHandler(() => {
      // 初めて開いたときの GET /api/me の 401 は、切れたのではなく、まだログインしていないだけ
      if (queryClient.getQueryData(ME_KEY)) {
        queryClient.setQueryData(EXPIRED_KEY, true)
      }
      queryClient.setQueryData(ME_KEY, null)
    })
    return () => setUnauthorizedHandler(null)
  }, [queryClient])
}
