import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import formStyles from '../components/AuthLayout.module.css'
import { ChannelDetailsDialog } from '../components/ChannelDetailsDialog'
import { CreateChannelDialog } from '../components/CreateChannelDialog'
import { TextField } from '../components/TextField'
import { WithWorkspaces } from '../components/WithWorkspaces'
import { WorkspaceLayout } from '../components/WorkspaceLayout'
import { hasErrorCode, joinChannel, type Channel, type Workspace } from '../lib/api/client'
import {
  channelLabel,
  channelsKey,
  filterChannels,
  refreshChannels,
  useChannels,
} from '../lib/channels'
import { CHANNEL_GONE_MESSAGE, errorMessage } from '../lib/messages'
import styles from './ChannelsPage.module.css'
import { NotFoundPage } from './NotFoundPage'
import pageStyles from './WorkspacePages.module.css'
import { setTitle } from '../lib/title'

/**
 * S-22 の中身。オーナーには、各行に「詳細」（D-03）を出す（参加していないパブリックも、ここから編集・削除できる）。
 * 詳細から削除したら、行が消えるので、見出しへフォーカスを移す
 */
function ChannelsScreen({ workspace }: { workspace: Workspace }) {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const heading = useRef<HTMLHeadingElement>(null)
  const channels = useChannels(workspace.id)
  const [query, setQuery] = useState('')
  const [creating, setCreating] = useState(false)
  const [details, setDetails] = useState<number | null>(null)
  const removed = useRef(false)
  useEffect(() => {
    if (details === null && removed.current) {
      removed.current = false
      heading.current?.focus()
    }
  }, [details])
  useEffect(() => {
    setTitle(`チャンネルを探す | ${workspace.name} | Slack風チャット`)
    // 画面を移ったら、見出しへフォーカスを移す（docs/screens.md 3.6）
    heading.current?.focus()
  }, [workspace.name])
  const join = useMutation({
    mutationFn: (channel: Channel) => joinChannel(channel.conversationId),
    onSuccess: async (_, channel) => {
      await refreshChannels(queryClient, workspace.id)
      void navigate(`/w/${workspace.id}/c/${channel.conversationId}`)
    },
    onError: (error) => {
      if (hasErrorCode(error, 'NOT_FOUND')) {
        // 消えた・非公開になった。一覧を読み直すと、その行は消える
        void queryClient.invalidateQueries({ queryKey: channelsKey(workspace.id) })
      }
    },
  })

  let body
  if (channels.isError) {
    body = (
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
    )
  } else if (channels.data === undefined) {
    body = <p className={pageStyles.muted}>読み込み中…</p>
  } else {
    const shown = filterChannels(channels.data, query)
    const total = channels.data.length
    body = (
      <>
        <p className={pageStyles.muted}>
          {shown.length === total ? `${total}件` : `${total}件中 ${shown.length}件`}
        </p>
        {shown.length === 0 ? (
          <p>見つかりません</p>
        ) : (
          <ul className={styles.list} aria-label="チャンネル一覧">
            {shown.map((c) => (
              <li key={c.conversationId} className={styles.row}>
                <div className={styles.what}>
                  <p>
                    {c.joined ? (
                      <Link className={styles.name} to={`/w/${workspace.id}/c/${c.conversationId}`}>
                        <span>{channelLabel(c)}</span>
                        <span className="visually-hidden">（参加中）</span>
                      </Link>
                    ) : (
                      <span className={styles.name}>{channelLabel(c)}</span>
                    )}
                  </p>
                  {c.description && <p className={pageStyles.muted}>{c.description}</p>}
                  <p className={pageStyles.muted}>参加者 {c.memberCount}人</p>
                </div>
                <div className={styles.actions}>
                  {c.joined ? (
                    <span className={styles.badge} aria-hidden="true">
                      参加中
                    </span>
                  ) : (
                    <button
                      type="button"
                      className="button"
                      aria-label={`${c.name} に参加する`}
                      disabled={join.isPending}
                      onClick={() => join.mutate(c)}
                    >
                      参加する
                    </button>
                  )}
                  {workspace.role === 'owner' && (
                    <button
                      type="button"
                      className="button"
                      aria-label={`${c.name} の詳細`}
                      aria-haspopup="dialog"
                      onClick={() => setDetails(c.conversationId)}
                    >
                      詳細
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </>
    )
  }

  return (
    <>
      <header className={pageStyles.head}>
        <h1 ref={heading} tabIndex={-1}>
          チャンネルを探す
        </h1>
      </header>
      <div className={styles.body}>
        {workspace.role === 'owner' && (
          <div>
            <button type="button" className="button" onClick={() => setCreating(true)}>
              チャンネルを作る
            </button>
          </div>
        )}
        <p className={formStyles.error} role="alert">
          {join.isError &&
            (hasErrorCode(join.error, 'NOT_FOUND')
              ? CHANNEL_GONE_MESSAGE
              : errorMessage(join.error))}
        </p>
        <TextField
          label="絞り込み"
          hint="名前の一部"
          type="search"
          autoComplete="off"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        {body}
      </div>
      {creating && (
        <CreateChannelDialog workspaceId={workspace.id} onClose={() => setCreating(false)} />
      )}
      {details !== null && (
        <ChannelDetailsDialog
          workspace={workspace}
          conversationId={details}
          onClose={() => setDetails(null)}
          onRemoved={() => {
            removed.current = true
            setDetails(null)
          }}
        />
      )}
    </>
  )
}

/** S-22 チャンネルを探す（`/w/:workspaceId/channels`）。参加していないワークスペースは S-90 */
export function ChannelsPage() {
  const { workspaceId } = useParams()
  return (
    <WithWorkspaces>
      {(workspaces) => {
        const workspace = workspaces.find((w) => String(w.id) === workspaceId)
        if (!workspace) {
          return <NotFoundPage />
        }
        return (
          <WorkspaceLayout workspace={workspace} workspaces={workspaces}>
            <ChannelsScreen workspace={workspace} />
          </WorkspaceLayout>
        )
      }}
    </WithWorkspaces>
  )
}
