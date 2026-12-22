import { useQuery, type QueryClient } from '@tanstack/react-query'
import { listWorkspaces, type Workspace } from './api/client'

/** 参加しているワークスペースのキャッシュのキー。ログアウトすると消す（lib/auth の signOut） */
export const WORKSPACES_KEY = ['workspaces'] as const

export function useWorkspaces() {
  return useQuery({ queryKey: WORKSPACES_KEY, queryFn: listWorkspaces })
}

/** 作った・参加したワークスペースを、一覧の最後に足す（一覧は参加した順） */
export function addWorkspace(queryClient: QueryClient, workspace: Workspace) {
  queryClient.setQueryData<Workspace[]>(WORKSPACES_KEY, (list = []) =>
    list.some((w) => w.id === workspace.id) ? list : [...list, workspace],
  )
}
