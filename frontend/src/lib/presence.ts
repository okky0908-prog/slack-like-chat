import { useQuery, type QueryClient } from '@tanstack/react-query'
import { getPresence } from './api/client'

/** すべてのワークスペースのオンライン状態。取りこぼしを確かめるときに、まとめて読み直す */
export const PRESENCE_KEY = ['presence'] as const

/** この人がオンラインか。まだ分からない・読めなかったときは undefined（印を出さない） */
export function useIsOnline(workspaceId: number) {
  const { data } = useQuery({
    queryKey: [...PRESENCE_KEY, workspaceId],
    queryFn: async () => (await getPresence(workspaceId)).userIds,
  })
  return (userId: number) => data?.includes(userId)
}

/** 届いた変化（`presence.changed`）を入れる。読んでいる途中のものは、変わる前の答えかもしれないので読み直す */
export async function changePresence(
  queryClient: QueryClient,
  { userId, online }: { userId: number; online: boolean },
) {
  queryClient.setQueriesData<number[]>({ queryKey: PRESENCE_KEY }, (userIds) => {
    const others = userIds?.filter((id) => id !== userId)
    return online ? others?.concat(userId) : others
  })
  const reading = queryClient
    .getQueryCache()
    .findAll({ queryKey: PRESENCE_KEY, fetchStatus: 'fetching' })
  // 初めて読んでいる途中のものは、読み直しを頼んでも前の答えを待ってしまうので、先に止める
  await queryClient.cancelQueries({
    queryKey: PRESENCE_KEY,
    predicate: (query) => query.state.data === undefined,
  })
  await queryClient.invalidateQueries({
    queryKey: PRESENCE_KEY,
    predicate: (query) => reading.includes(query),
  })
}
