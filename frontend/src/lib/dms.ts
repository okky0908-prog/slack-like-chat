import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import type { ActivityCounts, ReadState, Sidebar, SidebarDm } from './api/client'
import { useMe } from './auth'
import { sidebarKey } from './channels'
import { throttle } from './reads'
import { useRealtime } from './realtime/context'
import type { PostChanged } from './realtime/posts'
import { applyActivity, applyRead, countPost, type Counted } from './unread'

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

/** 未読と DM の並びを、届いた知らせで直す。ほかの知らせと、取りこぼしの読み直しは components/RealtimeUpdates が行う */
export function useSidebarUpdates(workspaceId: number) {
  const queryClient = useQueryClient()
  const meId = useMe().data?.id
  const [refresh] = useState(() =>
    throttle(() => void queryClient.invalidateQueries({ queryKey: sidebarKey(workspaceId) })),
  )
  function update(change: (sidebar: Sidebar) => Counted) {
    const current = queryClient.getQueryData<Sidebar>(sidebarKey(workspaceId))
    if (current !== undefined) {
      const { sidebar, stale } = change(current)
      queryClient.setQueryData(sidebarKey(workspaceId), sidebar)
      if (stale) {
        refresh()
      }
    }
  }
  useRealtime({
    onEvent: ({ type, data }) => {
      if (type === 'post.changed') {
        const change = data as PostChanged
        update((sidebar) =>
          countPost({ ...sidebar, dms: bumpDm(sidebar.dms, change) }, change, meId),
        )
      } else if (type === 'read.changed') {
        update((sidebar) => applyRead(sidebar, data as ReadState))
      } else if (type === 'activity.changed') {
        const counts = data as ActivityCounts
        // 知らせは、ほかのワークスペースの分も届く
        if (counts.workspaceId === workspaceId) {
          update((sidebar) => ({ sidebar: applyActivity(sidebar, counts), stale: false }))
        }
      }
    },
    onCatchUp: () => {},
  })
}
