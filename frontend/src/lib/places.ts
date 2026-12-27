import type { Sidebar } from './api/client'
import { channelLabel } from './channels'

/** 参加しているチャンネルと DM。検索（S-25）と、メンションと返信（S-24）で、場所の名前と URL に使う */
export function placesOf(sidebar: Sidebar | undefined) {
  return [
    ...(sidebar?.channels ?? []).map((c) => ({
      id: c.conversationId,
      kind: 'c',
      label: channelLabel(c),
    })),
    ...(sidebar?.dms ?? []).map((d) => ({
      id: d.conversationId,
      kind: 'd',
      label: `DM：${sidebar?.users[d.partnerId].displayName}`,
    })),
  ]
}

export type Place = ReturnType<typeof placesOf>[number]
