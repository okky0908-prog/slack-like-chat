import { useQuery, type QueryClient } from '@tanstack/react-query'
import {
  ApiError,
  getSidebar,
  hasErrorCode,
  listChannels,
  type Channel,
  type Sidebar,
} from './api/client'
import { forgetWorkspaceDrafts, keepChannelDrafts } from './drafts'
import { fold } from './members'
import { CHANNEL_NAME_TAKEN_MESSAGE, fieldErrorMessage } from './messages'

/** すべてのワークスペースのサイドバー。取りこぼしを確かめるときに、まとめて読み直す */
export const SIDEBAR_KEY = ['sidebar'] as const

export function sidebarKey(workspaceId: number) {
  return [...SIDEBAR_KEY, workspaceId] as const
}

export const CHANNELS_KEY = ['channels'] as const

export function channelsKey(workspaceId: number) {
  return [...CHANNELS_KEY, workspaceId] as const
}

export const CHANNEL_MEMBERS_KEY = ['channelMembers'] as const

/** チャンネルの参加者（D-03） */
export function channelMembersKey(conversationId: number) {
  return [...CHANNEL_MEMBERS_KEY, conversationId] as const
}

/** サイドバーを読む。見られなくなった場所の下書きも、ここで消す（AC-F42-5） */
async function readSidebar(workspaceId: number): Promise<Sidebar> {
  try {
    const sidebar = await getSidebar(workspaceId)
    keepChannelDrafts(
      workspaceId,
      sidebar.channels.map((c) => c.conversationId),
    )
    return sidebar
  } catch (error) {
    // キックされた・ワークスペースが消えた
    if (hasErrorCode(error, 'NOT_FOUND')) {
      forgetWorkspaceDrafts(workspaceId)
    }
    throw error
  }
}

export function useSidebar(workspaceId: number, enabled = true) {
  return useQuery({
    queryKey: sidebarKey(workspaceId),
    queryFn: () => readSidebar(workspaceId),
    enabled,
  })
}

export function useChannels(workspaceId: number) {
  return useQuery({
    queryKey: channelsKey(workspaceId),
    queryFn: () => listChannels(workspaceId),
  })
}

/**
 * 参加した・作ったあと。サイドバーとチャンネル一覧を読み直す（読み終わるまで待つ）。
 * 一覧は、今の画面で使っていなくても（`#general` の画面など）、手元にあれば読み直す。
 * 古い一覧のまま移ると、移った先で「見つかりません」が一瞬出るため
 */
export async function refreshChannels(queryClient: QueryClient, workspaceId: number) {
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: sidebarKey(workspaceId) }),
    queryClient.invalidateQueries({ queryKey: channelsKey(workspaceId), refetchType: 'all' }),
  ])
}

/** チャンネルの印と名前（`# 名前`、プライベートは `🔒 名前`） */
export function channelLabel(channel: { name: string; isPrivate: boolean }) {
  return `${channel.isPrivate ? '🔒' : '#'} ${channel.name}`
}

/**
 * S-22 の絞り込み（AC-F22-1）。名前に、入れた文字が含まれるチャンネルだけを残す。
 * 大文字と小文字・全角と半角は区別せず、前後の空白は除く。並びは変えない
 */
export function filterChannels(channels: Channel[], query: string): Channel[] {
  const needle = fold(query.trim())
  return channels.filter((c) => fold(c.name).includes(needle))
}

/** 名前と説明の欄に出す理由。ほかの失敗なら、どちらも undefined */
export function channelFieldErrors(error: unknown): { name?: string; description?: string } {
  if (hasErrorCode(error, 'CHANNEL_NAME_TAKEN')) {
    return { name: CHANNEL_NAME_TAKEN_MESSAGE }
  }
  if (!(error instanceof ApiError) || error.code !== 'VALIDATION_ERROR') {
    return {}
  }
  const code = (field: string) => error.fieldErrors.find((e) => e.field === field)?.code
  const name = code('name')
  const description = code('description')
  return {
    name: name && fieldErrorMessage('channelName', name),
    description: description && fieldErrorMessage('channelDescription', description),
  }
}
