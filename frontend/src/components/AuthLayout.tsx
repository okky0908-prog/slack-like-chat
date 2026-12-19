import type { ReactNode } from 'react'
import { useEffect } from 'react'
import styles from './AuthLayout.module.css'

/** 中央にカードを1枚置く画面の枠。見出しをブラウザのタブの名前にも使う */
export function AuthLayout({ title, children }: { title: string; children: ReactNode }) {
  useEffect(() => {
    document.title = `${title} | Slack風チャット`
  }, [title])
  return (
    <main className={styles.page}>
      <div className={styles.card}>
        <h1>{title}</h1>
        {children}
      </div>
    </main>
  )
}
