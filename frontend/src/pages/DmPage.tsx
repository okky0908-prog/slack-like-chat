import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router'
import formStyles from '../components/AuthLayout.module.css'
import { Avatar } from '../components/Avatar'
import { ConversationView } from '../components/ConversationView'
import { OnlineMark } from '../components/OnlineMark'
import { PersonDialog } from '../components/PersonDialog'
import { WithWorkspaces } from '../components/WithWorkspaces'
import { WorkspaceLayout } from '../components/WorkspaceLayout'
import { getDm, hasErrorCode, listMembers, type Dm, type Workspace } from '../lib/api/client'
import { useMe } from '../lib/auth'
import { dmKey, membersKey } from '../lib/dms'
import { rememberChannel, rememberWorkspace } from '../lib/lastWorkspace'
import { DM_PARTNER_LEFT_MESSAGE, errorMessage } from '../lib/messages'
import { useIsOnline } from '../lib/presence'
import { useScreenHeading } from '../lib/screenHeading'
import { findWorkspace } from '../lib/workspaces'
import { NotFoundPage } from './NotFoundPage'
import styles from './WorkspacePages.module.css'

/** S-21 の中身。見出しは相手のアバター・表示名（押すと D-08）・オンライン状態・ステータス。あとは S-20 と同じ */
function DmScreen({ workspace, dm }: { workspace: Workspace; dm: Dm }) {
  const me = useMe().data
  const queryClient = useQueryClient()
  const partner = dm.users[dm.partnerId]
  const isOnline = useIsOnline(workspace.id)
  const heading = useScreenHeading(
    `${partner.displayName} | ${workspace.name} | Slack風チャット`,
    dm.conversationId,
  )
  const [introducing, setIntroducing] = useState(false)
  const members = useQuery({
    queryKey: membersKey(workspace.id),
    queryFn: () => listMembers(workspace.id),
  })
  const statusText = members.data?.find((m) => m.id === dm.partnerId)?.statusText
  useEffect(() => {
    if (me) {
      rememberWorkspace(me.id, workspace.id)
      rememberChannel(me.id, workspace.id, dm.conversationId)
    }
  }, [workspace.id, dm.conversationId, me])
  return (
    <>
      {introducing && (
        <PersonDialog
          workspaceId={workspace.id}
          person={{ id: dm.partnerId, ...partner }}
          onClose={() => setIntroducing(false)}
        />
      )}
      <ConversationView
        header={
          <header className={styles.head}>
            <Avatar {...partner} size={28} />
            <h1 ref={heading} tabIndex={-1}>
              <button
                type="button"
                className={styles.titleButton}
                aria-haspopup="dialog"
                onClick={() => setIntroducing(true)}
              >
                {partner.displayName}
              </button>
            </h1>
            {!dm.partnerLeft && (
              <p className={styles.headDescription}>
                <OnlineMark online={isOnline(dm.partnerId)} text />
              </p>
            )}
            {statusText && <p className={styles.headDescription}>{statusText}</p>}
            <Link className={styles.searchLink} to={`/w/${workspace.id}/search`}>
              検索
            </Link>
          </header>
        }
        kind="d"
        conversationId={dm.conversationId}
        workspaceId={workspace.id}
        partnerId={dm.partnerId}
        intro={`${partner.displayName} さんとのやり取りの始まりです`}
        isOwner={false}
        heading={heading}
        closed={dm.partnerLeft ? DM_PARTNER_LEFT_MESSAGE : null}
        onSendFailed={(error) => {
          // 開いている間に、相手がいなくなった
          if (hasErrorCode(error, 'DM_PARTNER_LEFT')) {
            void queryClient.invalidateQueries({ queryKey: dmKey(dm.conversationId) })
          }
        }}
      />
    </>
  )
}

function OpenDm({
  workspace,
  workspaces,
  dmId,
}: {
  workspace: Workspace
  workspaces: Workspace[]
  dmId: number
}) {
  const dm = useQuery({ queryKey: dmKey(dmId), queryFn: () => getDm(dmId) })
  if (hasErrorCode(dm.error, 'NOT_FOUND') || (dm.data && dm.data.workspaceId !== workspace.id)) {
    return <NotFoundPage />
  }
  return (
    <WorkspaceLayout workspace={workspace} workspaces={workspaces} conversationId={dmId}>
      {dm.data ? (
        <DmScreen workspace={workspace} dm={dm.data} />
      ) : (
        <div className={styles.body}>
          {dm.isError ? (
            <>
              <p className={formStyles.error} role="alert">
                {errorMessage(dm.error)}
              </p>
              <div>
                <button type="button" className="button" onClick={() => void dm.refetch()}>
                  もう一度試す
                </button>
              </div>
            </>
          ) : (
            <p className={styles.muted}>読み込み中…</p>
          )}
        </div>
      )}
    </WorkspaceLayout>
  )
}

/** S-21 DM（`/w/:workspaceId/d/:dmId`、F-31）。2人のほか・ない DM・別のワークスペースの DM は S-90 */
export function DmPage() {
  const { workspaceId, dmId } = useParams()
  return (
    <WithWorkspaces>
      {(workspaces) => {
        const workspace = findWorkspace(workspaces, workspaceId)
        const id = Number(dmId)
        if (!workspace || !Number.isSafeInteger(id)) {
          return <NotFoundPage />
        }
        return <OpenDm key={id} workspace={workspace} workspaces={workspaces} dmId={id} />
      }}
    </WithWorkspaces>
  )
}
