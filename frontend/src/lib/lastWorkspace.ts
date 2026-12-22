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
