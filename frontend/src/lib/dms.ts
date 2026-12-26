import { useQueryClient } from '@tanstack/react-query'
import type { Sidebar, SidebarDm } from './api/client'
import { sidebarKey } from './channels'
import { useRealtime } from './realtime/context'
import type { PostChanged } from './realtime/posts'

export function dmKey(conversationId: number) {
  return ['dm', conversationId] as const
}

/** メンバー一覧（S-23・D-08） */
export function membersKey(workspaceId: number) {
  return ['members', workspaceId] as const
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

/** サイドバーを、届いた知らせで直す。取りこぼしの読み直しは components/RealtimeConnection が行う */
export function useSidebarUpdates(workspaceId: number) {
  const queryClient = useQueryClient()
  useRealtime({
    onEvent: (event) => {
      if (event.type === 'conversation.added') {
        const added = event.data as { workspaceId: number }
        void queryClient.invalidateQueries({ queryKey: sidebarKey(added.workspaceId) })
      } else if (event.type === 'post.changed') {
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
