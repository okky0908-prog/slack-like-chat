import { useState } from 'react'
import { Navigate } from 'react-router'
import { AuthLayout } from '../components/AuthLayout'
import { CreateWorkspaceDialog } from '../components/CreateWorkspaceDialog'
import { MeMenu } from '../components/MeMenu'
import { WithWorkspaces } from '../components/WithWorkspaces'
import { useMe } from '../lib/auth'
import { pickWorkspace } from '../lib/lastWorkspace'
import styles from './HomePage.module.css'

/** S-10 ワークスペースなしの案内（docs/screens.md 4章、AC-F13-3） */
function NoWorkspace() {
  const [creating, setCreating] = useState(false)
  return (
    <AuthLayout title="ワークスペースがありません">
      <p>招待リンクをもらったら、開くと参加できます</p>
      <button type="button" className="button button-primary" onClick={() => setCreating(true)}>
        ワークスペースを作る
      </button>
      <MeMenu className={styles.meButton} />
      {creating && <CreateWorkspaceDialog onClose={() => setCreating(false)} />}
    </AuthLayout>
  )
}

/**
 * トップ（`/`。docs/screens.md 2.1）。今も参加しているもののうち、このブラウザで最後に開いていたワークスペースへ移る。
 * 参加しているものがなければ S-10 を出す
 */
export function HomePage() {
  const me = useMe().data
  return (
    <WithWorkspaces>
      {(workspaces) => {
        const workspace = me ? pickWorkspace(me.id, workspaces) : undefined
        return workspace ? (
          <Navigate to={`/w/${workspace.id}/c/${workspace.generalChannelId}`} replace />
        ) : (
          <NoWorkspace />
        )
      }}
    </WithWorkspaces>
  )
}
