import type { ReactNode } from 'react'
import type { Workspace } from '../lib/api/client'
import { errorMessage } from '../lib/messages'
import { useWorkspaces } from '../lib/workspaces'
import styles from './AuthLayout.module.css'

/** 参加しているワークスペースを読んでから描く。読んでいる間と、読めなかったとき（もう一度試せる）は、そのことを出す */
export function WithWorkspaces({ children }: { children: (workspaces: Workspace[]) => ReactNode }) {
  const workspaces = useWorkspaces()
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
  if (workspaces.data === undefined) {
    return (
      <main className={styles.page}>
        <output>読み込み中…</output>
      </main>
    )
  }
  return children(workspaces.data)
}
