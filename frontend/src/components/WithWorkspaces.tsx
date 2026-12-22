import type { ReactNode } from 'react'
import type { Workspace } from '../lib/api/client'
import { errorMessage } from '../lib/messages'
import { useWorkspaces } from '../lib/workspaces'
import styles from './AuthLayout.module.css'

/**
 * 参加しているワークスペースを読んでから描く。読んでいる間と、読めなかったとき（もう一度試せる）は、そのことを出す。
 * 一度読めたあとの、裏での読み直し（ウィンドウに戻ったとき など）の失敗では、今の画面を残す（書きかけの入力を消さないため）
 */
export function WithWorkspaces({ children }: { children: (workspaces: Workspace[]) => ReactNode }) {
  const workspaces = useWorkspaces()
  if (workspaces.data !== undefined) {
    return children(workspaces.data)
  }
  if (workspaces.isError) {
    return (
      <main className={styles.page}>
        <div className={styles.card}>
          <p role="alert">{errorMessage(workspaces.error)}</p>
          <button type="button" className="button" onClick={() => void workspaces.refetch()}>
            もう一度試す
          </button>
        </div>
      </main>
    )
  }
  return (
    <main className={styles.page}>
      <output>読み込み中…</output>
    </main>
  )
}
