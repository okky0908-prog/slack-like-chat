import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import formStyles from '../components/AuthLayout.module.css'
import { ChannelDetailsDialog } from '../components/ChannelDetailsDialog'
import { ConversationView } from '../components/ConversationView'
import { Redirect } from '../components/Redirect'
import { WithWorkspaces } from '../components/WithWorkspaces'
import { WorkspaceLayout } from '../components/WorkspaceLayout'
import { hasErrorCode, joinChannel, type Channel, type Workspace } from '../lib/api/client'
import {
  channelLabel,
  channelsKey,
  refreshChannels,
  useChannels,
  useSidebar,
} from '../lib/channels'
import { CHANNEL_GONE_MESSAGE, errorMessage } from '../lib/messages'
import { useMe } from '../lib/auth'
import {
  pickConversation,
  rememberChannel,
  rememberedChannel,
  rememberWorkspace,
} from '../lib/lastWorkspace'
import { useScreenHeading } from '../lib/screenHeading'
import { findWorkspace } from '../lib/workspaces'
import { NotFoundPage } from './NotFoundPage'
import styles from './WorkspacePages.module.css'

/**
 * `/w/:workspaceId`（docs/screens.md 2.1）。このブラウザで最後に開いていたチャンネル・DM へ移る（AC-F13-1）。
 * 覚えていなければ、すぐに `#general` へ移る。覚えていれば、サイドバー（参加しているチャンネルと、投稿のある DM）を読んで、
 * まだ参加していればそこへ、抜けた・消えた・読めなかったときは `#general` へ移る。参加していなければ S-90
 */
export function WorkspaceIndexPage() {
  const { workspaceId } = useParams()
  return (
    <WithWorkspaces>
      {(workspaces) => {
        const workspace = findWorkspace(workspaces, workspaceId)
        return workspace ? <OpenLastChannel workspace={workspace} /> : <NotFoundPage />
      }}
    </WithWorkspaces>
  )
}

function OpenLastChannel({ workspace }: { workspace: Workspace }) {
  const me = useMe().data
  const last = me ? rememberedChannel(me.id, workspace.id) : null
  const check = last !== null && last !== workspace.generalChannelId
  const sidebar = useSidebar(workspace.id, check)
  if (check && sidebar.data === undefined && !sidebar.isError) {
    return (
      <main className={formStyles.page}>
        <output>読み込み中…</output>
      </main>
    )
  }
  const target =
    check && me && sidebar.data
      ? pickConversation(me.id, workspace, sidebar.data)
      : `/w/${workspace.id}/c/${workspace.generalChannelId}`
  return <Redirect to={target} />
}

/** 開くチャンネルの、見出しに要るところ */
interface OpenChannel {
  conversationId: number
  name: string
  isPrivate: boolean
}

/**
 * S-20 の中身。見出しと、投稿の一覧・入力欄（components/ConversationView）。
 * 見出しの説明と参加者の数は、チャンネルの一覧から読む（`#general` は、読み終わるまで名前だけを出す）
 */
function ChannelScreen({ workspace, channel }: { workspace: Workspace; channel: OpenChannel }) {
  const me = useMe().data
  const info = useChannels(workspace.id).data?.find(
    (c) => c.conversationId === channel.conversationId,
  )
  const label = channelLabel(channel)
  const heading = useScreenHeading(
    `${label} | ${workspace.name} | Slack風チャット`,
    channel.conversationId,
  )
  const navigate = useNavigate()
  // 開いている D-03 と、どこから開いたか（参加者の数からなら、参加者へフォーカスを置く）
  const [details, setDetails] = useState<'name' | 'participants' | null>(null)
  useEffect(() => {
    if (me) {
      rememberWorkspace(me.id, workspace.id)
      rememberChannel(me.id, workspace.id, channel.conversationId)
    }
  }, [workspace.id, channel.conversationId, me])
  return (
    <>
      {details && (
        <ChannelDetailsDialog
          workspace={workspace}
          conversationId={channel.conversationId}
          focusParticipants={details === 'participants'}
          onClose={() => setDetails(null)}
          onRemoved={() => {
            setDetails(null)
            void navigate(`/w/${workspace.id}/c/${workspace.generalChannelId}`)
          }}
        />
      )}
      <ConversationView
        header={
          <header className={styles.head}>
            <h1 ref={heading} tabIndex={-1}>
              {/* 名前を押すと D-03（docs/screens.md S-20） */}
              <button
                type="button"
                className={styles.titleButton}
                aria-haspopup="dialog"
                onClick={() => setDetails('name')}
              >
                {label}
              </button>
            </h1>
            {info?.description && <p className={styles.headDescription}>{info.description}</p>}
            {info && (
              // 参加者の数を押すと D-03 の参加者（docs/screens.md S-20）
              <button
                type="button"
                className={styles.memberCount}
                aria-haspopup="dialog"
                onClick={() => setDetails('participants')}
              >
                参加者 {info.memberCount}人
              </button>
            )}
            <Link className={styles.searchLink} to={`/w/${workspace.id}/search`}>
              検索
            </Link>
          </header>
        }
        key={channel.conversationId}
        kind="c"
        conversationId={channel.conversationId}
        workspaceId={workspace.id}
        intro={`${label} の始まりです`}
        isOwner={workspace.role === 'owner'}
        heading={heading}
      />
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
  const heading = useScreenHeading(
    `${label} | ${workspace.name} | Slack風チャット`,
    channel.conversationId,
  )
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
      <WorkspaceLayout workspace={workspace} workspaces={workspaces} conversationId={channelId}>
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
    <WorkspaceLayout workspace={workspace} workspaces={workspaces} conversationId={channelId}>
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
 * `#general` は全員が参加しているので、チャンネルの一覧を待たずに開く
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
          <WorkspaceLayout workspace={workspace} workspaces={workspaces} conversationId={id}>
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
