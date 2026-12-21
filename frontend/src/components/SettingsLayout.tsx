import type { ReactNode } from 'react'
import { useEffect } from 'react'
import { Link } from 'react-router'
import styles from './SettingsLayout.module.css'

/**
 * ワークスペースの外の設定の画面（S-30・S-31）の枠。見出しをブラウザのタブの名前にも使う。
 * 「アカウント」への切り替えは、S-31 を作る段階1 の6本目で足す。戻り先は、S-10 ができるまで仮のトップ
 */
export function SettingsLayout({ title, children }: { title: string; children: ReactNode }) {
  useEffect(() => {
    document.title = `${title} | Slack風チャット`
  }, [title])
  return (
    <main className={styles.page}>
      <div className={styles.card}>
        <p>
          <Link to="/">← 戻る</Link>
        </p>
        <h1>{title}</h1>
        {children}
      </div>
    </main>
  )
}
