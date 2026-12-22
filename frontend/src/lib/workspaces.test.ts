import { QueryClient } from '@tanstack/react-query'
import { describe, expect, test } from 'vitest'
import { addWorkspace, WORKSPACES_KEY } from './workspaces'

const DEV = { id: 7, name: '開発', role: 'owner' as const, generalChannelId: 70 }
const SALES = { id: 8, name: '営業', role: 'member' as const, generalChannelId: 80 }

describe('ワークスペースの一覧に足す', () => {
  test('一覧の最後に足す', () => {
    const queryClient = new QueryClient()
    queryClient.setQueryData(WORKSPACES_KEY, [DEV])

    addWorkspace(queryClient, SALES)

    expect(queryClient.getQueryData(WORKSPACES_KEY)).toEqual([DEV, SALES])
  })

  test('まだ一覧を読んでいなければ_その1件だけの一覧にする', () => {
    const queryClient = new QueryClient()

    addWorkspace(queryClient, DEV)

    expect(queryClient.getQueryData(WORKSPACES_KEY)).toEqual([DEV])
  })

  test('もう一覧にあれば_二重に足さない', () => {
    const queryClient = new QueryClient()
    queryClient.setQueryData(WORKSPACES_KEY, [DEV, SALES])

    addWorkspace(queryClient, DEV)

    expect(queryClient.getQueryData(WORKSPACES_KEY)).toEqual([DEV, SALES])
  })
})
