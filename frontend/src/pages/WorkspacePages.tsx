import { useEffect, useRef } from 'react'
import { Navigate, useParams } from 'react-router'
import { WithWorkspaces } from '../components/WithWorkspaces'
import { WorkspaceLayout } from '../components/WorkspaceLayout'
import type { Workspace } from '../lib/api/client'
import { useMe } from '../lib/auth'
import { rememberWorkspace } from '../lib/lastWorkspace'
import { NotFoundPage } from './NotFoundPage'
import styles from './WorkspacePages.module.css'

function findWorkspace(workspaces: Workspace[], id: string | undefined) {
  return workspaces.find((w) => String(w.id) === id)
}

/**
 * `/w/:workspaceId`（docs/screens.md 2.1）。`#general` へ移る。参加していなければ S-90。
 * 最後に開いていたチャンネル・DM へ移るのは、チャンネルが2つ以上になる段階1 の15本目で足す
 */
export function WorkspaceIndexPage() {
  const { workspaceId } = useParams()
  return (
    <WithWorkspaces>
      {(workspaces) => {
        const workspace = findWorkspace(workspaces, workspaceId)
        return workspace ? (
          <Navigate to={`/w/${workspace.id}/c/${workspace.generalChannelId}`} replace />
        ) : (
          <NotFoundPage />
        )
      }}
    </WithWorkspaces>
  )
}

/** S-20 の中身。投稿の一覧と入力欄は段階2 で作る。今は見出しと案内だけ */
function ChannelScreen({ workspace }: { workspace: Workspace }) {
  const me = useMe().data
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    document.title = `# general | ${workspace.name} | Slack風チャット`
    // 画面を移ったら、見出しへフォーカスを移す（docs/screens.md 3.6）
    heading.current?.focus()
    if (me) {
      rememberWorkspace(me.id, workspace.id)
    }
  }, [workspace.id, workspace.name, me])
  return (
    <>
      <header className={styles.head}>
        <h1 ref={heading} tabIndex={-1}>
          # general
        </h1>
      </header>
      <div className={styles.body}>
        <p className={styles.introTitle}># general の始まりです</p>
        <p className={styles.muted}>投稿の機能は、これから作ります</p>
      </div>
    </>
  )
}

/**
 * S-20 チャンネル（`/w/:workspaceId/c/:channelId`）。参加していないワークスペースと、見られないチャンネルは S-90。
 * ほかのチャンネルを開くのは、サイドバーを作る段階1 の15本目で足すので、今は `#general` だけを開ける
 */
export function ChannelPage() {
  const { workspaceId, channelId } = useParams()
  return (
    <WithWorkspaces>
      {(workspaces) => {
        const workspace = findWorkspace(workspaces, workspaceId)
        if (!workspace || String(workspace.generalChannelId) !== channelId) {
          return <NotFoundPage />
        }
        return (
          <WorkspaceLayout
            workspace={workspace}
            workspaces={workspaces}
            channelId={workspace.generalChannelId}
          >
            <ChannelScreen workspace={workspace} />
          </WorkspaceLayout>
        )
      }}
    </WithWorkspaces>
  )
}
