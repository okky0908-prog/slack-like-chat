import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef } from 'react'
import { Navigate, useParams } from 'react-router'
import formStyles from '../components/AuthLayout.module.css'
import { WithWorkspaces } from '../components/WithWorkspaces'
import { WorkspaceLayout } from '../components/WorkspaceLayout'
import { hasErrorCode, joinChannel, type Channel, type Workspace } from '../lib/api/client'
import { channelLabel, channelsKey, refreshChannels, useChannels } from '../lib/channels'
import { CHANNEL_GONE_MESSAGE, errorMessage } from '../lib/messages'
import { useMe } from '../lib/auth'
import { rememberWorkspace } from '../lib/lastWorkspace'
import { NotFoundPage } from './NotFoundPage'
import styles from './WorkspacePages.module.css'

function findWorkspace(workspaces: Workspace[], id: string | undefined) {
  return workspaces.find((w) => String(w.id) === id)
}

/**
 * `/w/:workspaceId`（docs/screens.md 2.1）。`#general` へ移る。参加していなければ S-90。
 * 最後に開いていたチャンネル・DM へ移るのは、チャンネルが2つ以上になる段階1 の15b で足す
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

/** 開くチャンネルの、見出しに要るところ */
interface OpenChannel {
  conversationId: number
  name: string
  isPrivate: boolean
}

/** 見出しへフォーカスを移し、タブの題名を変える（docs/screens.md 3.6） */
function useScreenHeading(title: string) {
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    document.title = title
    heading.current?.focus()
  }, [title])
  return heading
}

/** S-20 の中身。投稿の一覧と入力欄は段階2 で作る。今は見出しと案内だけ */
function ChannelScreen({ workspace, channel }: { workspace: Workspace; channel: OpenChannel }) {
  const me = useMe().data
  const label = channelLabel(channel)
  const heading = useScreenHeading(`${label} | ${workspace.name} | Slack風チャット`)
  useEffect(() => {
    if (me) {
      rememberWorkspace(me.id, workspace.id)
    }
  }, [workspace.id, me])
  return (
    <>
      <header className={styles.head}>
        <h1 ref={heading} tabIndex={-1}>
          {label}
        </h1>
      </header>
      <div className={styles.body}>
        <p className={styles.introTitle}>{label} の始まりです</p>
        <p className={styles.muted}>投稿の機能は、これから作ります</p>
      </div>
    </>
  )
}

/**
 * 参加していないパブリックを URL で開いたとき（docs/screens.md S-20）。名前・説明・参加者の数と「参加する」だけを出す（AC-F22-2）。
 * 参加すると、チャンネルの一覧とサイドバーを読み直し、チャンネルの画面に変わる
 */
function ChannelPreview({ workspace, channel }: { workspace: Workspace; channel: Channel }) {
  const queryClient = useQueryClient()
  const label = channelLabel(channel)
  const heading = useScreenHeading(`${label} | ${workspace.name} | Slack風チャット`)
  const join = useMutation({
    mutationFn: () => joinChannel(channel.conversationId),
    onSuccess: () => refreshChannels(queryClient, workspace.id),
    onError: (error) => {
      if (hasErrorCode(error, 'NOT_FOUND')) {
        // 消えた・非公開になった。一覧を読み直すと、この画面は S-90 に変わる
        void queryClient.invalidateQueries({ queryKey: channelsKey(workspace.id) })
      }
    },
  })
  return (
    <>
      <header className={styles.head}>
        <h1 ref={heading} tabIndex={-1}>
          {label}
        </h1>
      </header>
      <div className={styles.body}>
        {channel.description && <p>{channel.description}</p>}
        <p className={styles.muted}>参加者 {channel.memberCount}人</p>
        <p>参加すると、過去の投稿も読めます</p>
        <div>
          <button
            type="button"
            className="button button-primary"
            disabled={join.isPending}
            onClick={() => join.mutate()}
          >
            {join.isPending ? '参加しています…' : '参加する'}
          </button>
        </div>
        <p className={formStyles.error} role="alert">
          {join.isError &&
            (hasErrorCode(join.error, 'NOT_FOUND')
              ? CHANNEL_GONE_MESSAGE
              : errorMessage(join.error))}
        </p>
      </div>
    </>
  )
}

/** `#general` のほかのチャンネル。チャンネルの一覧（パブリックの全部と、参加しているプライベート）から探す。なければ S-90 */
function OtherChannel({
  workspace,
  workspaces,
  channelId,
}: {
  workspace: Workspace
  workspaces: Workspace[]
  channelId: number
}) {
  const channels = useChannels(workspace.id)
  if (channels.data === undefined) {
    return (
      <WorkspaceLayout workspace={workspace} workspaces={workspaces} channelId={channelId}>
        <div className={styles.body}>
          {channels.isError ? (
            <>
              <p className={formStyles.error} role="alert">
                {errorMessage(channels.error)}
              </p>
              <div>
                <button type="button" className="button" onClick={() => void channels.refetch()}>
                  もう一度試す
                </button>
              </div>
            </>
          ) : (
            <p className={styles.muted}>読み込み中…</p>
          )}
        </div>
      </WorkspaceLayout>
    )
  }
  const channel = channels.data.find((c) => c.conversationId === channelId)
  if (!channel) {
    return <NotFoundPage />
  }
  return (
    <WorkspaceLayout workspace={workspace} workspaces={workspaces} channelId={channelId}>
      {channel.joined ? (
        <ChannelScreen workspace={workspace} channel={channel} />
      ) : (
        <ChannelPreview workspace={workspace} channel={channel} />
      )}
    </WorkspaceLayout>
  )
}

/**
 * S-20 チャンネル（`/w/:workspaceId/c/:channelId`）。参加していないワークスペースと、見られないチャンネルは S-90。
 * `#general` は全員が参加しているので、チャンネルの一覧を読まずに開く
 */
export function ChannelPage() {
  const { workspaceId, channelId } = useParams()
  return (
    <WithWorkspaces>
      {(workspaces) => {
        const workspace = findWorkspace(workspaces, workspaceId)
        const id = Number(channelId)
        if (!workspace || !Number.isSafeInteger(id)) {
          return <NotFoundPage />
        }
        if (id !== workspace.generalChannelId) {
          return (
            <OtherChannel key={id} workspace={workspace} workspaces={workspaces} channelId={id} />
          )
        }
        return (
          <WorkspaceLayout workspace={workspace} workspaces={workspaces} channelId={id}>
            <ChannelScreen
              workspace={workspace}
              channel={{ conversationId: id, name: 'general', isPrivate: false }}
            />
          </WorkspaceLayout>
        )
      }}
    </WithWorkspaces>
  )
}
