import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { ApiError, getMe, setUnauthorizedHandler, type Me } from './api/client'
import { forgetDrafts, keepDraftsOf } from './drafts'
import { SEND_POST_KEY } from './outbox'

/** 自分の情報のキャッシュのキー。ログインしていなければ値は null */
export const ME_KEY = ['me'] as const

/**
 * ログアウトの状態になった理由。S-01 の案内と、S-01 へ移るときに戻り先を付けるかに使う（docs/screens.md 3.5）
 * - expired：使っている途中でログインが切れた。「もう一度ログインしてください」を出し、元の画面に戻れるようにする
 * - logout・withdrawn：自分でログアウトした・退会した。戻り先は付けない（その画面に戻る理由がないため）
 */
export type SignOutReason = 'expired' | 'logout' | 'withdrawn'

// ['me'] の下に置くと、['me'] を取り直すときに巻き込まれて消えるので、別の名前にする
const SIGN_OUT_KEY = ['signOutReason'] as const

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

/**
 * 人ごとの情報（ワークスペースの一覧など）のキャッシュを消す。同じブラウザで別の人がログインしたときに、前の人のものを見せないため。
 * 自分の情報と、ログアウトの理由は残す（呼ぶ側が入れ替える）
 */
function forgetUserData(queryClient: QueryClient) {
  queryClient.removeQueries({
    predicate: (query) => query.queryKey[0] !== ME_KEY[0] && query.queryKey[0] !== SIGN_OUT_KEY[0],
  })
  // 送れていない投稿も消す
  const mutations = queryClient.getMutationCache()
  for (const mutation of mutations.findAll({ mutationKey: SEND_POST_KEY })) {
    mutations.remove(mutation)
  }
}

/** ログイン・登録したときに、自分の情報を入れ替える */
export function setMe(queryClient: QueryClient, me: Me) {
  forgetUserData(queryClient)
  keepDraftsOf(me.id)
  queryClient.setQueryData<SignOutReason | null>(SIGN_OUT_KEY, null)
  queryClient.setQueryData(ME_KEY, me)
}

/** ログアウト・退会の操作（useMutation の mutationKey）に付ける名前 */
export const SIGN_OUT_MUTATION_KEY = ['signOut'] as const

/**
 * 自分でログアウト・退会をしている途中か。応答より先に WebSocket が 4401 で閉じられることがあり、
 * それを「ログインが切れた」と取り違えないために使う
 */
export function isSigningOut(queryClient: QueryClient) {
  return queryClient.isMutating({ mutationKey: SIGN_OUT_MUTATION_KEY }) > 0
}

/** ログアウトの状態にする。理由は、S-01 の案内と戻り先に使う */
export function signOut(queryClient: QueryClient, reason: SignOutReason) {
  forgetUserData(queryClient)
  // 切れただけなら、書きかけを残す（ログインし直すと続きを書ける。AC-F42-4）
  if (reason !== 'expired') {
    forgetDrafts()
  }
  queryClient.setQueryData<SignOutReason | null>(SIGN_OUT_KEY, reason)
  queryClient.setQueryData(ME_KEY, null)
}

/**
 * ログインが切れた。すでにログアウトの状態なら何もしない
 * （自分でログアウトした直後、画面が替わる前に WebSocket が 4401 で閉じられたときに、理由を上書きしないため）
 */
export function expireLogin(queryClient: QueryClient) {
  if (queryClient.getQueryData(ME_KEY)) {
    signOut(queryClient, 'expired')
  }
}

/**
 * ログアウトの状態になった理由を、S-01 で1度だけ受け取る。受け取った理由は消す
 * （残すと、そのあとにログインの要る画面へ移ったときも戻り先を付けず、S-01 に戻るたびに案内も出てしまうため）
 */
export function useTakeSignOutReason(): SignOutReason | null {
  const queryClient = useQueryClient()
  const reason = useSignOutReason()
  const [taken] = useState(reason)
  useEffect(() => {
    queryClient.setQueryData<SignOutReason | null>(SIGN_OUT_KEY, null)
  }, [queryClient])
  return taken
}

/** ログアウトの状態になった理由。まだログインしていないだけか、S-01 で受け取ったあとなら null */
export function useSignOutReason(): SignOutReason | null {
  // 値の変化を見張る。消さない・取り直さない設定は useSignOutOnUnauthorized が付ける
  // （見張る人のいないキャッシュは既定の5分で消され、案内も消えてしまうため）
  const reason = useQuery<SignOutReason | null>({
    queryKey: SIGN_OUT_KEY,
    queryFn: () => null,
    initialData: null,
  })
  return reason.data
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
    queryClient.setQueryDefaults(SIGN_OUT_KEY, { gcTime: Infinity, staleTime: Infinity })
    setUnauthorizedHandler(() => {
      // 初めて開いたときの GET /api/me の 401 は、切れたのではなく、まだログインしていないだけ
      if (queryClient.getQueryData(ME_KEY)) {
        expireLogin(queryClient)
      } else {
        queryClient.setQueryData(ME_KEY, null)
      }
    })
    return () => setUnauthorizedHandler(null)
  }, [queryClient])
}
