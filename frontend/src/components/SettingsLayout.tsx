import type { ReactNode } from 'react'
import { useEffect } from 'react'
import { Link, NavLink } from 'react-router'
import styles from './SettingsLayout.module.css'
import { setTitle } from '../lib/title'

/**
 * ワークスペースの外の設定の画面（S-30・S-31）の枠。見出しをブラウザのタブの名前にも使う。
 * 今の画面のタブには、NavLink が aria-current="page" を付ける。戻り先は、S-10 ができるまで仮のトップ
 */
export function SettingsLayout({ title, children }: { title: string; children: ReactNode }) {
  useEffect(() => {
    setTitle(`${title} | Slack風チャット`)
  }, [title])
  return (
    <main className={styles.page}>
      <div className={styles.card}>
        <p>
          <Link to="/">← 戻る</Link>
        </p>
        <h1>{title}</h1>
        <nav className={styles.tabs} aria-label="設定">
          <NavLink to="/settings/profile">プロフィール</NavLink>
          <NavLink to="/settings/account">アカウント</NavLink>
        </nav>
        {children}
      </div>
    </main>
  )
}

/** 設定の画面の区切り。見出しを区切りの名前にする（読み上げで区切りを移れるように） */
export function SettingsSection({
  title,
  danger = false,
  children,
}: {
  title: string
  /** 元に戻せない操作の区切り。見出しを赤くする */
  danger?: boolean
  children: ReactNode
}) {
  const id = `settings-${title}`
  return (
    <section
      className={danger ? `${styles.section} ${styles.danger}` : styles.section}
      aria-labelledby={id}
    >
      <h2 id={id}>{title}</h2>
      {children}
    </section>
  )
}
