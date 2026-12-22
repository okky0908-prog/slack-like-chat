import { QueryClient } from '@tanstack/react-query'
import { describe, expect, test } from 'vitest'
import type { Workspace } from './api/client'
import { addWorkspace, WORKSPACES_KEY } from './workspaces'

const DEV = { id: 7, name: '開発', role: 'owner' as const, generalChannelId: 70 }
const SALES = { id: 8, name: '営業', role: 'member' as const, generalChannelId: 80 }

describe('ワークスペースの一覧に足す', () => {
  test('一覧の最後に足す', async () => {
    const queryClient = new QueryClient()
    queryClient.setQueryData(WORKSPACES_KEY, [DEV])

    await addWorkspace(queryClient, SALES)

    expect(queryClient.getQueryData(WORKSPACES_KEY)).toEqual([DEV, SALES])
  })

  test('まだ一覧を読んでいなければ_その1件だけの一覧にする', async () => {
    const queryClient = new QueryClient()

    await addWorkspace(queryClient, DEV)

    expect(queryClient.getQueryData(WORKSPACES_KEY)).toEqual([DEV])
  })

  test('もう一覧にあれば_二重に足さない', async () => {
    const queryClient = new QueryClient()
    queryClient.setQueryData(WORKSPACES_KEY, [DEV, SALES])

    await addWorkspace(queryClient, DEV)

    expect(queryClient.getQueryData(WORKSPACES_KEY)).toEqual([DEV, SALES])
  })

  test('足す前から読み直していても_その応答で足したものを消さない', async () => {
    const queryClient = new QueryClient()
    queryClient.setQueryData(WORKSPACES_KEY, [DEV])
    // 作る前に始まった読み直し。応答（作る前の一覧）は、足したあとに返る
    let respond: (list: Workspace[]) => void = () => {}
    void queryClient
      .fetchQuery({
        queryKey: WORKSPACES_KEY,
        queryFn: () => new Promise<Workspace[]>((resolve) => (respond = resolve)),
      })
      .catch(() => {})

    await addWorkspace(queryClient, SALES)
    respond([DEV])
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(queryClient.getQueryData(WORKSPACES_KEY)).toEqual([DEV, SALES])
  })
})
