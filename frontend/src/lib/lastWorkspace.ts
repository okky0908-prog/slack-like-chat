import type { Workspace } from './api/client'

/*
 * そのブラウザで最後に開いていたワークスペース（docs/screens.md 2.1 の `/`）。
 * 同じブラウザを別の人が使うこともあるので、人ごとに覚える。ブラウザに保存できない設定（保存を止めている など）でも、失敗にはしない
 */

const key = (userId: number) => `chat:lastWorkspace:${userId}`

export function rememberWorkspace(userId: number, workspaceId: number): void {
  try {
    localStorage.setItem(key(userId), String(workspaceId))
  } catch {
    // 覚えられなくても、次に開いたときに一覧の先頭を開くだけ
  }
}

function remembered(userId: number): string | null {
  try {
    return localStorage.getItem(key(userId))
  } catch {
    return null
  }
}

/** 今も参加しているもののうち、最後に開いていたもの。なければ一覧の先頭（参加した順で最初のもの） */
export function pickWorkspace(userId: number, workspaces: Workspace[]): Workspace | undefined {
  const last = remembered(userId)
  return workspaces.find((w) => String(w.id) === last) ?? workspaces[0]
}

/*
 * ワークスペースごとに、そのブラウザで最後に開いていたチャンネル（AC-F13-1。`/w/:id` で開く）。
 * 覚えるのは、参加して開いたチャンネルだけ（参加していないパブリックを見ただけでは覚えない）
 */

const channelKey = (userId: number, workspaceId: number) =>
  `chat:lastChannel:${userId}:${workspaceId}`

export function rememberChannel(userId: number, workspaceId: number, conversationId: number): void {
  try {
    localStorage.setItem(channelKey(userId, workspaceId), String(conversationId))
  } catch {
    // 覚えられなくても、次に開いたときに #general を開くだけ
  }
}

/** 覚えているチャンネル。覚えていなければ null */
export function rememberedChannel(userId: number, workspaceId: number): number | null {
  try {
    const value = Number(localStorage.getItem(channelKey(userId, workspaceId)) ?? Number.NaN)
    return Number.isSafeInteger(value) ? value : null
  } catch {
    return null
  }
}

/** 覚えているチャンネルが、参加しているもの（サイドバー）にあればそれ。なければ #general */
export function pickChannel(
  userId: number,
  workspace: Workspace,
  joined: { conversationId: number }[],
): number {
  const last = rememberedChannel(userId, workspace.id)
  return joined.some((c) => c.conversationId === last)
    ? (last as number)
    : workspace.generalChannelId
}
