import { useQuery, type QueryClient } from '@tanstack/react-query'
import { listWorkspaces, type Workspace } from './api/client'
import { keepWorkspaceDrafts } from './drafts'

/** 参加しているワークスペースのキャッシュのキー。ログアウトすると消す（lib/auth の signOut） */
export const WORKSPACES_KEY = ['workspaces'] as const

export function useWorkspaces() {
  return useQuery({
    queryKey: WORKSPACES_KEY,
    queryFn: async () => {
      const workspaces = await listWorkspaces()
      keepWorkspaceDrafts(workspaces.map((w) => w.id))
      return workspaces
    },
  })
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

/** 名前を変えたワークスペースを、一覧の同じ場所で置き換える（変える前から走っている読み直しは止める） */
export async function replaceWorkspace(queryClient: QueryClient, workspace: Workspace) {
  await queryClient.cancelQueries({ queryKey: WORKSPACES_KEY })
  queryClient.setQueryData<Workspace[]>(WORKSPACES_KEY, (list) =>
    list?.map((w) => (w.id === workspace.id ? workspace : w)),
  )
}

/** 開いていないワークスペースに、未読ができた（AC-F13-2） */
export function markWorkspaceUnread(queryClient: QueryClient, workspaceId: number) {
  queryClient.setQueryData<Workspace[]>(WORKSPACES_KEY, (list) =>
    list?.map((w) => (w.id === workspaceId ? { ...w, hasUnread: true } : w)),
  )
}

/** 退出・削除したワークスペースを、一覧から除く（除く前から走っている読み直しは止める） */
export async function removeWorkspace(queryClient: QueryClient, workspaceId: number) {
  await queryClient.cancelQueries({ queryKey: WORKSPACES_KEY })
  queryClient.setQueryData<Workspace[]>(WORKSPACES_KEY, (list) =>
    list?.filter((w) => w.id !== workspaceId),
  )
}

/** URL の ID に当たる、参加しているワークスペース */
export function findWorkspace(workspaces: Workspace[], id: string | undefined) {
  return workspaces.find((w) => String(w.id) === id)
}
