import { useQueryClient, type QueryKey } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router'
import type { ActivityCounts, ReadState, Workspace } from '../lib/api/client'
import { ACTIVITY_KEY, activityKey } from '../lib/activity'
import { ME_KEY, useMe } from '../lib/auth'
import { CHANNEL_MEMBERS_KEY, CHANNELS_KEY, SIDEBAR_KEY } from '../lib/channels'
import { DM_KEY, MEMBERS_KEY } from '../lib/dms'
import { changePresence, PRESENCE_KEY } from '../lib/presence'
import { throttle } from '../lib/reads'
import { useRealtime } from '../lib/realtime/context'
import type { PostChanged } from '../lib/realtime/posts'
import { isUnreadGone, isUnreadPost } from '../lib/unread'
import { markWorkspaceUnread, removeWorkspace, WORKSPACES_KEY } from '../lib/workspaces'
import styles from './RealtimeConnection.module.css'

/** 見られなくなった知らせの中身（docs/api.md 4.3） */
interface Removed {
  workspaceId: number
  name: string
  reason: 'kicked' | 'removed' | 'left' | 'deleted'
  /** 操作した人 */
  byUserId: number
}

/** 理由の文（docs/screens.md 3.5）。前に名前を付けて出す。自分から抜けたときは出さない */
const REASONS = {
  kicked: 'から退出させられました',
  removed: 'から外されました',
  deleted: 'は削除されました',
  left: '',
}

/** 投稿のほかの、取りこぼしの確認で取り直すもの。今の画面で使っているものだけが、すぐに取り直される */
const CATCH_UP_KEYS: QueryKey[] = [
  WORKSPACES_KEY,
  SIDEBAR_KEY,
  CHANNELS_KEY,
  CHANNEL_MEMBERS_KEY,
  MEMBERS_KEY,
  DM_KEY,
  ACTIVITY_KEY,
  PRESENCE_KEY,
]

/** 知らせの種類ごとの、取り直すもの。投稿の中の人の表示は、components/ConversationView が直す */
const REFRESH_KEYS: Record<string, QueryKey[]> = {
  'user.changed': [SIDEBAR_KEY, CHANNEL_MEMBERS_KEY, MEMBERS_KEY, DM_KEY, ACTIVITY_KEY],
  'workspace.changed': [WORKSPACES_KEY, CHANNEL_MEMBERS_KEY, MEMBERS_KEY],
  // DM は、相手がいなくなると書けなくなる（AC-F31-4）
  'workspace.membersChanged': [
    MEMBERS_KEY,
    CHANNELS_KEY,
    CHANNEL_MEMBERS_KEY,
    DM_KEY,
    PRESENCE_KEY,
  ],
  'workspace.channelsChanged': [CHANNELS_KEY],
  // ミュートを切り替えると、ワークスペースの未読の印も変わる
  'conversation.changed': [WORKSPACES_KEY, SIDEBAR_KEY, CHANNELS_KEY, CHANNEL_MEMBERS_KEY],
  'conversation.added': [WORKSPACES_KEY, SIDEBAR_KEY, CHANNELS_KEY],
  'conversation.removed': [WORKSPACES_KEY, SIDEBAR_KEY, CHANNELS_KEY, ACTIVITY_KEY],
  'workspace.removed': [WORKSPACES_KEY],
}

/**
 * 人・ワークスペース・チャンネルの変化の知らせを受けて、一覧を取り直す。
 * 開いている場所を見られなくなったら、次の場所へ移り、理由を帯で出す（docs/screens.md 3.5）
 */
export function RealtimeUpdates() {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const me = useMe().data
  const [notice, setNotice] = useState<{ name: string; reason: string } | null>(null)

  function refresh(keys: QueryKey[], refetchType: 'active' | 'all' = 'active') {
    for (const queryKey of keys) {
      void queryClient.invalidateQueries({ queryKey, refetchType })
    }
  }

  /** 次の場所へ移る。自分の操作なら、理由は分かっているので出さない */
  function leave(to: string, { name, reason, byUserId }: Removed) {
    void navigate(to, { replace: true })
    if (byUserId !== me?.id) {
      setNotice({ name, reason: REASONS[reason] })
    }
  }

  const isOpen = (path: string) => pathname === path || pathname.startsWith(`${path}/`)

  async function onWorkspaceRemoved(removed: Removed) {
    // 先に一覧から除く（除く前にトップへ移ると、まだ一覧にあるこのワークスペースへ戻ってしまう）
    await removeWorkspace(queryClient, removed.workspaceId)
    if (isOpen(`/w/${removed.workspaceId}`)) {
      leave('/', removed)
    }
    refresh(REFRESH_KEYS['workspace.removed'])
  }

  function onConversationRemoved(removed: Removed & { conversationId: number }) {
    const { workspaceId, conversationId } = removed
    // 先に移ってから取り直す（取り直しが先だと、移る前に「参加する」や「見つかりません」が一瞬出る）
    if (isOpen(`/w/${workspaceId}/c/${conversationId}`)) {
      const general = queryClient
        .getQueryData<Workspace[]>(WORKSPACES_KEY)
        ?.find((w) => w.id === workspaceId)?.generalChannelId
      leave(general === undefined ? '/' : `/w/${workspaceId}/c/${general}`, removed)
    }
    refresh(REFRESH_KEYS['conversation.removed'])
  }

  // 開いているワークスペースの未読は、サイドバーで数える（lib/dms）。ここでは、ほかのワークスペースの印だけを直す（AC-F13-2）
  const openId = Number(/^\/w\/(\d+)/.exec(pathname)?.[1])
  const [refreshWorkspaces] = useState(() =>
    throttle(() => void queryClient.invalidateQueries({ queryKey: WORKSPACES_KEY })),
  )
  function onPost({ workspaceId, post }: PostChanged) {
    if (workspaceId === undefined || workspaceId === openId) {
      return
    }
    const isMarked = queryClient
      .getQueryData<Workspace[]>(WORKSPACES_KEY)
      ?.some((w) => w.id === workspaceId && w.hasUnread)
    // ミュート中の会話かは、ここでは分からないので、サーバーに聞く（AC-F55-1）
    if (isUnreadGone(post, me?.id) || (isUnreadPost(post, me?.id) && !isMarked)) {
      refreshWorkspaces()
    }
  }
  function onRead({ workspaceId }: ReadState) {
    if (workspaceId !== openId) {
      refreshWorkspaces()
    }
  }
  function onActivity({ workspaceId, activityUnreadCount }: ActivityCounts) {
    void queryClient.invalidateQueries({ queryKey: activityKey(workspaceId) })
    if (workspaceId === openId) {
      return
    }
    if (activityUnreadCount > 0) {
      markWorkspaceUnread(queryClient, workspaceId)
    } else {
      refreshWorkspaces()
    }
  }
  // 別のワークスペースへ移ったら、今まで開いていたものの印を取り直す
  const lastOpenId = useRef(openId)
  useEffect(() => {
    if (openId > 0 && lastOpenId.current > 0 && lastOpenId.current !== openId) {
      refreshWorkspaces()
    }
    lastOpenId.current = openId || lastOpenId.current
  }, [openId, refreshWorkspaces])

  useRealtime({
    onEvent: ({ type, data }) => {
      if (type === 'post.changed') {
        onPost(data as PostChanged)
      } else if (type === 'read.changed') {
        onRead(data as ReadState)
      } else if (type === 'activity.changed') {
        onActivity(data as ActivityCounts)
      } else if (type === 'presence.changed') {
        void changePresence(queryClient, data as { userId: number; online: boolean })
      }
      if (type === 'workspace.removed') {
        void onWorkspaceRemoved(data as Removed)
      } else if (type === 'conversation.removed') {
        onConversationRemoved(data as Removed & { conversationId: number })
      } else if (type === 'conversation.added') {
        // 開いていない一覧も取り直す。古いままだと、増えた会話へ移ったときに「見つかりません」が一瞬出る
        refresh(REFRESH_KEYS[type], 'all')
      } else {
        refresh(REFRESH_KEYS[type] ?? [])
        if (type === 'user.changed' && (data as { userId: number }).userId === me?.id) {
          refresh([ME_KEY])
        }
      }
    },
    onCatchUp: () => refresh(CATCH_UP_KEYS),
  })

  return (
    notice && (
      <div className={`${styles.bar} ${styles.notice}`}>
        <output className={styles.message}>
          <span className={styles.name}>{notice.name}</span>
          <span>{notice.reason}</span>
        </output>
        <button type="button" className={styles.reload} onClick={() => setNotice(null)}>
          閉じる
        </button>
      </div>
    )
  )
}
