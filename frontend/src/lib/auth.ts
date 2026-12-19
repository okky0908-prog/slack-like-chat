import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { ApiError, getMe, setUnauthorizedHandler, type Me } from './api/client'

/** 自分の情報のキャッシュのキー。ログインしていなければ値は null */
export const ME_KEY = ['me'] as const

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
  queryClient.setQueryData(ME_KEY, me)
}

/**
 * 使っている途中で API が 401 になったら（別のブラウザでパスワードを変えた、期限が切れた など）、ログアウトの状態にする。
 * ログインが要る画面の守り（components/RequireAuth）が、元の画面を覚えて S-01 へ移す（AC-F02-4）
 */
export function useSignOutOnUnauthorized() {
  const queryClient = useQueryClient()
  useEffect(() => {
    setUnauthorizedHandler(() => setMe(queryClient, null))
    return () => setUnauthorizedHandler(null)
  }, [queryClient])
}
