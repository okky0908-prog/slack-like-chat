import { useQuery, type QueryClient } from '@tanstack/react-query'
import { listWorkspaces, type Workspace } from './api/client'

/** 参加しているワークスペースのキャッシュのキー。ログアウトすると消す（lib/auth の signOut） */
export const WORKSPACES_KEY = ['workspaces'] as const

export function useWorkspaces() {
  return useQuery({ queryKey: WORKSPACES_KEY, queryFn: listWorkspaces })
}

/**
 * 作った・参加したワークスペースを、一覧の最後に足す（一覧は参加した順）。
 * 足す前から走っている読み直しは止める（その応答は足す前の一覧なので、返ると足したものが消え、移った先が S-90 になるため）
 */
export async function addWorkspace(queryClient: QueryClient, workspace: Workspace) {
  await queryClient.cancelQueries({ queryKey: WORKSPACES_KEY })
  queryClient.setQueryData<Workspace[]>(WORKSPACES_KEY, (list = []) =>
    list.some((w) => w.id === workspace.id) ? list : [...list, workspace],
  )
}
