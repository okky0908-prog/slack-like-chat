import { useRef, useState, type ReactNode } from 'react'
import { Link, NavLink } from 'react-router'
import type { Workspace } from '../lib/api/client'
import { CreateWorkspaceDialog } from './CreateWorkspaceDialog'
import { MeMenu } from './MeMenu'
import { MenuButton } from './MenuButton'
import menuStyles from './MenuButton.module.css'
import styles from './WorkspaceLayout.module.css'

/**
 * ワークスペースの枠（docs/screens.md 3.1）。左上にワークスペースの切替、左にサイドバー、左下に自分のメニューを置く。
 * サイドバーの中身（チャンネル・DM・未読）は、サイドバーの API ができる段階1 の15本目で足す。今は `#general` だけを出す。
 * 640px 未満でサイドバーを開け閉めする形（docs/screens.md 1章）も15本目で作り、今は本体の上に並べる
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
          <h2 className={styles.sectionTitle}>チャンネル</h2>
          <ul className={styles.items}>
            <li>
              <Link
                className={styles.item}
                to={`/w/${workspace.id}/c/${workspace.generalChannelId}`}
                aria-current={channelId === workspace.generalChannelId ? 'page' : undefined}
              >
                <span aria-hidden="true">#</span> general
              </Link>
            </li>
          </ul>
        </nav>
        <div className={styles.foot}>
          <MeMenu className={styles.meButton} placement="above" />
        </div>
      </div>
      <main className={styles.main}>{children}</main>
      {creating && (
        <CreateWorkspaceDialog onClose={() => setCreating(false)} returnFocus={switcher} />
      )}
    </div>
  )
}
