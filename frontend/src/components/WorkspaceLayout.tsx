import { useRef, useState, type ReactNode } from 'react'
import { Link, NavLink } from 'react-router'
import type { SidebarChannel, Workspace } from '../lib/api/client'
import { channelLabel, useSidebar } from '../lib/channels'
import { CreateChannelDialog } from './CreateChannelDialog'
import { CreateWorkspaceDialog } from './CreateWorkspaceDialog'
import { MeMenu } from './MeMenu'
import { MenuButton } from './MenuButton'
import menuStyles from './MenuButton.module.css'
import styles from './WorkspaceLayout.module.css'

/**
 * ワークスペースの枠（docs/screens.md 3.1）。左上にワークスペースの切替、左にサイドバー、左下に自分のメニューを置く。
 * サイドバーには、参加しているチャンネルを出す（読んでいる間と、読めなかったときは `#general` だけ）。DM と未読は、それぞれを作る段階で足す。
 * 640px 未満でサイドバーを開け閉めする形（docs/screens.md 1章）は 15b で作り、今は本体の上に並べる
 */
export function WorkspaceLayout({
  workspace,
  workspaces,
  channelId,
  children,
}: {
  workspace: Workspace
  workspaces: Workspace[]
  /** 開いているチャンネル。チャンネルでない画面（S-26 など）では渡さない */
  channelId?: number
  children: ReactNode
}) {
  const [creating, setCreating] = useState(false)
  const [creatingChannel, setCreatingChannel] = useState(false)
  const sidebar = useSidebar(workspace.id)
  const general: SidebarChannel = {
    conversationId: workspace.generalChannelId,
    name: 'general',
    isPrivate: false,
    isGeneral: true,
    isMuted: false,
    lastSeq: 0,
  }
  const channels = sidebar.data?.channels ?? [general]
  // 切替のメニューから開いた D-01 を閉じたら、切替のボタンへフォーカスを戻す（メニューの中のボタンは、開くと同時に消えるため）
  const switcher = useRef<HTMLButtonElement>(null)
  return (
    <div className={styles.frame}>
      <div className={styles.sidebar}>
        <div className={styles.head}>
          <MenuButton
            className={styles.switcher}
            listLabel="ワークスペース"
            buttonRef={switcher}
            label={
              <>
                <span className={menuStyles.labelText}>{workspace.name}</span>
                <span className="visually-hidden">（ワークスペースの切替）</span>
                <span aria-hidden="true">▾</span>
              </>
            }
          >
            {(close) => (
              <>
                {workspaces.map((w) => (
                  <li key={w.id}>
                    <Link
                      to={`/w/${w.id}`}
                      aria-current={w.id === workspace.id ? 'page' : undefined}
                      onClick={close}
                    >
                      {w.name}
                    </Link>
                  </li>
                ))}
                <li>
                  <Link to={`/w/${workspace.id}/settings`} onClick={close}>
                    ワークスペースの設定
                  </Link>
                </li>
                <li>
                  <button
                    type="button"
                    className="link-button"
                    onClick={() => {
                      close()
                      setCreating(true)
                    }}
                  >
                    ワークスペースを作る
                  </button>
                </li>
              </>
            )}
          </MenuButton>
        </div>
        <nav className={styles.nav} aria-label="サイドバー">
          <ul className={styles.items}>
            <li>
              {/* 今の画面なら、NavLink が aria-current="page" を付ける */}
              <NavLink className={styles.item} to={`/w/${workspace.id}/members`} end>
                <span aria-hidden="true">👥</span> メンバー
              </NavLink>
            </li>
          </ul>
          <div className={styles.sectionHead}>
            <h2 className={styles.sectionTitle}>チャンネル</h2>
            {workspace.role === 'owner' && (
              <button
                type="button"
                className={styles.add}
                aria-label="チャンネルを作る"
                onClick={() => setCreatingChannel(true)}
              >
                ＋
              </button>
            )}
          </div>
          <ul className={styles.items} aria-label="チャンネル">
            {channels.map((c) => (
              <li key={c.conversationId}>
                <Link
                  className={styles.item}
                  to={`/w/${workspace.id}/c/${c.conversationId}`}
                  aria-current={channelId === c.conversationId ? 'page' : undefined}
                >
                  {channelLabel(c)}
                </Link>
              </li>
            ))}
          </ul>
          {sidebar.isError && sidebar.data === undefined && (
            <div className={styles.sidebarError}>
              <p>チャンネルを読めませんでした</p>
              <button type="button" className="link-button" onClick={() => void sidebar.refetch()}>
                チャンネルをもう一度読む
              </button>
            </div>
          )}
          <ul className={styles.items}>
            <li>
              <NavLink className={styles.item} to={`/w/${workspace.id}/channels`} end>
                チャンネルを探す
              </NavLink>
            </li>
          </ul>
        </nav>
        <div className={styles.foot}>
          <MeMenu className={styles.meButton} placement="above" />
        </div>
      </div>
      <main className={styles.main}>{children}</main>
      {creatingChannel && (
        <CreateChannelDialog workspaceId={workspace.id} onClose={() => setCreatingChannel(false)} />
      )}
      {creating && (
        <CreateWorkspaceDialog onClose={() => setCreating(false)} returnFocus={switcher} />
      )}
    </div>
  )
}
