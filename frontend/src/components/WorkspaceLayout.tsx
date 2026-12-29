import {
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from 'react'
import { Link, NavLink, useLocation } from 'react-router'
import type { SidebarChannel, Workspace } from '../lib/api/client'
import { channelLabel, useSidebar } from '../lib/channels'
import { useSidebarUpdates } from '../lib/dms'
import { useIsOnline } from '../lib/presence'
import { useTitleCount } from '../lib/title'
import { tabCount, unreadLabel } from '../lib/unread'
import { Avatar } from './Avatar'
import { CreateChannelDialog } from './CreateChannelDialog'
import { CreateWorkspaceDialog } from './CreateWorkspaceDialog'
import { MeMenu } from './MeMenu'
import { MenuButton } from './MenuButton'
import menuStyles from './MenuButton.module.css'
import { OnlineMark } from './OnlineMark'
import styles from './WorkspaceLayout.module.css'

/**
 * ワークスペースの枠（docs/screens.md 3.1）。左上にワークスペースの切替、左にサイドバー、左下に自分のメニューを置く。
 * サイドバーには、「メンションと返信」と、参加しているチャンネルを出す（読んでいる間と、読めなかったときは `#general` だけ）。DM は、投稿のあるものを新しい順に出す。未読は、チャンネルは太字とメンションの数、ほかは数で出す。DM には、相手のオンライン状態の印も出す。ミュート中のチャンネルは薄くし、メンションの数だけを出す。
 * 640px 未満（docs/screens.md 1章）は、サイドバーと本体を1つずつ出す。サイドバーは本体の左上のボタンで開き、
 * 閉じるボタン・Esc・リンクで閉じ、ほかの画面へ移ったときも閉じる。開くと閉じるボタンへ、閉じると開くボタンへフォーカスを移す。
 * リンクで別の画面へ移るときは、移った先の見出しへフォーカスが移るので、開くボタンへは戻さない
 */
export function WorkspaceLayout({
  workspace,
  workspaces,
  conversationId,
  children,
}: {
  workspace: Workspace
  workspaces: Workspace[]
  /** 開いているチャンネル・DM。ほかの画面（S-26 など）では渡さない */
  conversationId?: number
  children: ReactNode
}) {
  const [creating, setCreating] = useState(false)
  const [creatingChannel, setCreatingChannel] = useState(false)
  const sidebar = useSidebar(workspace.id)
  useSidebarUpdates(workspace.id)
  const isOnline = useIsOnline(workspace.id)
  useTitleCount(tabCount(sidebar.data))
  // 開いているワークスペースは、いつも新しいサイドバーで見る
  const hasUnread = (w: Workspace) =>
    w.id === workspace.id && sidebar.data
      ? sidebar.data.channels.some((c) => c.hasUnread && !c.isMuted) || tabCount(sidebar.data) > 0
      : w.hasUnread
  const general: SidebarChannel = {
    conversationId: workspace.generalChannelId,
    name: 'general',
    isPrivate: false,
    isGeneral: true,
    isMuted: false,
    hasUnread: false,
    mentionCount: 0,
    lastSeq: 0,
  }
  const channels = sidebar.data?.channels ?? [general]
  // 切替のメニューから開いた D-01 を閉じたら、切替のボタンへフォーカスを戻す（メニューの中のボタンは、開くと同時に消えるため）
  const switcher = useRef<HTMLButtonElement>(null)
  const sidebarId = useId()
  // ほかの画面へ移ったら（ダイアログで作ったあと・ブラウザの戻る など）閉じる。
  // 移ったときに開いた状態を消すので、元の画面へ戻っても開き直さない（描くあいだに、前の道と比べて直す）
  const { pathname } = useLocation()
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [shownPath, setShownPath] = useState(pathname)
  if (shownPath !== pathname) {
    setShownPath(pathname)
    setSidebarOpen(false)
  }
  const openButton = useRef<HTMLButtonElement>(null)
  const closeButton = useRef<HTMLButtonElement>(null)
  const sidebarRef = useRef<HTMLDivElement>(null)
  // 閉じたあと、開くボタンへフォーカスを戻すか（開くボタンは、閉じて描き直したあとでないと見えないので、描いたあとに移す）
  const returnFocus = useRef(false)
  useEffect(() => {
    if (sidebarOpen) {
      closeButton.current?.focus()
    } else if (returnFocus.current) {
      returnFocus.current = false
      focusIfShown(openButton.current)
    }
  }, [sidebarOpen])
  const closeSidebar = (focusOpenButton: boolean) => {
    if (!sidebarOpen) {
      return
    }
    returnFocus.current = focusOpenButton
    setSidebarOpen(false)
  }
  // 今の画面へのリンクなら、画面が変わらず見出しへフォーカスが移らないので、開くボタンへ戻す
  const closeOnLink = (event: MouseEvent<HTMLAnchorElement>) =>
    closeSidebar(event.currentTarget.getAttribute('aria-current') === 'page')
  const closeOnEscape = (event: KeyboardEvent) => {
    // 中のメニュー（ワークスペースの切替・自分のメニュー）が開いていれば、Esc はそちらを閉じる
    if (event.key === 'Escape' && !sidebarRef.current?.querySelector('[aria-expanded="true"]')) {
      closeSidebar(true)
    }
  }
  return (
    <div
      className={conversationId === undefined ? styles.frame : `${styles.frame} ${styles.fill}`}
      data-sidebar={sidebarOpen ? 'open' : 'closed'}
    >
      {/*
        Esc は、サイドバーの中にフォーカスがあるときに受ける（押せる部品のキーが、ここまで上がってくる）。
        document で受けると、切替のメニューの Esc（document で受ける）と、どちらが先かが決まらない
      */}
      {/* oxlint-disable-next-line jsx-a11y/no-static-element-interactions */}
      <div id={sidebarId} ref={sidebarRef} className={styles.sidebar} onKeyDown={closeOnEscape}>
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
                      onClick={(event) => {
                        close()
                        closeOnLink(event)
                      }}
                    >
                      <UnreadName name={w.name} unread={hasUnread(w)} mark />
                    </Link>
                  </li>
                ))}
                <li>
                  <Link
                    to={`/w/${workspace.id}/settings`}
                    onClick={(event) => {
                      close()
                      closeOnLink(event)
                    }}
                  >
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
          <button
            ref={closeButton}
            type="button"
            className={styles.close}
            aria-label="サイドバーを閉じる"
            onClick={() => closeSidebar(true)}
          >
            ✕
          </button>
        </div>
        <nav className={styles.nav} aria-label="サイドバー">
          <ul className={styles.items}>
            <li>
              <NavLink
                className={styles.item}
                to={`/w/${workspace.id}/activity`}
                end
                onClick={closeOnLink}
              >
                <span aria-hidden="true">🔔</span> メンションと返信
                <Count label="未読" count={sidebar.data?.activityUnreadCount} />
              </NavLink>
            </li>
            <li>
              {/* 今の画面なら、NavLink が aria-current="page" を付ける */}
              <NavLink
                className={styles.item}
                to={`/w/${workspace.id}/members`}
                end
                onClick={closeOnLink}
              >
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
                  aria-current={conversationId === c.conversationId ? 'page' : undefined}
                  onClick={closeOnLink}
                >
                  <span className={c.isMuted ? styles.muted : styles.name}>
                    <UnreadName name={channelLabel(c)} unread={c.hasUnread && !c.isMuted} />
                    {c.isMuted && <span className="visually-hidden">（ミュート中）</span>}
                  </span>
                  <Count label="メンション" count={c.mentionCount} strong />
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
              <NavLink
                className={styles.item}
                to={`/w/${workspace.id}/channels`}
                end
                onClick={closeOnLink}
              >
                チャンネルを探す
              </NavLink>
            </li>
          </ul>
          <div className={styles.sectionHead}>
            <h2 className={styles.sectionTitle}>ダイレクトメッセージ</h2>
          </div>
          {sidebar.data?.dms.length === 0 && (
            <p className={styles.hint}>
              <Link to={`/w/${workspace.id}/members`} onClick={closeOnLink}>
                メンバーの一覧
              </Link>
              から始められます
            </p>
          )}
          {sidebar.data && sidebar.data.dms.length > 0 && (
            <ul className={styles.items} aria-label="ダイレクトメッセージ">
              {sidebar.data.dms.map((d) => {
                const partner = sidebar.data.users[d.partnerId]
                return (
                  <li key={d.conversationId}>
                    <Link
                      className={styles.item}
                      to={`/w/${workspace.id}/d/${d.conversationId}`}
                      aria-current={conversationId === d.conversationId ? 'page' : undefined}
                      onClick={closeOnLink}
                    >
                      <OnlineMark online={isOnline(d.partnerId)} />
                      <Avatar {...partner} size={20} />
                      <span className={styles.partner}>{partner.displayName}</span>
                      <Count label="未読" count={d.unreadCount} />
                    </Link>
                  </li>
                )
              })}
            </ul>
          )}
        </nav>
        <div className={styles.foot}>
          <MeMenu className={styles.meButton} placement="above" />
        </div>
      </div>
      <main className={styles.main}>
        <div className={styles.topBar}>
          <button
            ref={openButton}
            type="button"
            className={styles.open}
            aria-label="サイドバーを開く"
            aria-expanded={sidebarOpen}
            aria-controls={sidebarId}
            onClick={() => setSidebarOpen(true)}
          >
            ☰
          </button>
        </div>
        {children}
      </main>
      {creatingChannel && (
        <CreateChannelDialog workspaceId={workspace.id} onClose={() => setCreatingChannel(false)} />
      )}
      {creating && (
        <CreateWorkspaceDialog onClose={() => setCreating(false)} returnFocus={switcher} />
      )}
    </div>
  )
}

/** 右端に出す数。読み上げでは、何の数かも伝える。`strong` なら、色と `@` で、ふつうの未読と見分ける（AC-F51-1） */
function Count({ label, count = 0, strong }: { label: string; count?: number; strong?: boolean }) {
  return (
    count > 0 && (
      <>
        <span
          className={strong ? `${styles.badge} ${styles.mention}` : styles.badge}
          aria-hidden="true"
        >
          {strong && '@'}
          {unreadLabel(count)}
        </span>
        <span className="visually-hidden">{`${label} ${unreadLabel(count)}件`}</span>
      </>
    )
  )
}

/** 未読があれば太字にする。読み上げでは、文字で伝える。`mark` なら、丸い印も出す */
function UnreadName({ name, unread, mark }: { name: string; unread: boolean; mark?: boolean }) {
  return unread ? (
    <>
      <span className={styles.unread}>{name}</span>
      {mark && (
        <span className={styles.mark} aria-hidden="true">
          ●
        </span>
      )}
      <span className="visually-hidden">（未読あり）</span>
    </>
  ) : (
    name
  )
}

/** 見えているときだけフォーカスを移す（開いたまま幅を広げると、開くボタンは隠れている） */
function focusIfShown(element: HTMLElement | null) {
  if (element && element.checkVisibility?.() !== false) {
    element.focus()
  }
}
