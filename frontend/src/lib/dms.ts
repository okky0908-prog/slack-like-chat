import { useQueryClient } from '@tanstack/react-query'
import type { Sidebar, SidebarDm } from './api/client'
import { sidebarKey } from './channels'
import { useRealtime } from './realtime/context'
import type { PostChanged } from './realtime/posts'

export const DM_KEY = ['dm'] as const

export function dmKey(conversationId: number) {
  return [...DM_KEY, conversationId] as const
}

export const MEMBERS_KEY = ['members'] as const

/** メンバー一覧（S-23・D-08） */
export function membersKey(workspaceId: number) {
  return [...MEMBERS_KEY, workspaceId] as const
}

/** 届いた投稿で、DM の並び（最後の投稿が新しい順）を直す。一覧にない会話・編集・削除・返信では変えない */
export function bumpDm(dms: SidebarDm[], { conversationId, post }: PostChanged): SidebarDm[] {
  const isNewPost = post.seq === post.changeSeq && post.parentId === null
  const dm = dms.find((d) => d.conversationId === conversationId)
  if (!isNewPost || dm === undefined || post.createdAt <= dm.lastPostAt) {
    return dms
  }
  return [{ ...dm, lastPostAt: post.createdAt }, ...dms.filter((d) => d !== dm)]
}

/** DM の並びを、届いた投稿で直す。ほかの知らせと、取りこぼしの読み直しは components/RealtimeUpdates が行う */
export function useSidebarUpdates(workspaceId: number) {
  const queryClient = useQueryClient()
  useRealtime({
    onEvent: (event) => {
      if (event.type === 'post.changed') {
        queryClient.setQueryData<Sidebar>(
          sidebarKey(workspaceId),
          (sidebar) =>
            sidebar && { ...sidebar, dms: bumpDm(sidebar.dms, event.data as PostChanged) },
        )
      }
    },
    onCatchUp: () => {},
  })
}
