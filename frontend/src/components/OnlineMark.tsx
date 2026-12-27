import styles from './OnlineMark.module.css'

/** オンライン状態の印（F-60）。塗りの丸と輪で見分け、読み上げでは文字で伝える。分からなければ出さない */
export function OnlineMark({ online, text }: { online: boolean | undefined; text?: boolean }) {
  if (online === undefined) {
    return null
  }
  const label = online ? 'オンライン' : 'オフライン'
  return (
    <>
      <span className={styles.mark} aria-hidden="true">
        {online ? '●' : '○'}
      </span>{' '}
      <span className={text ? undefined : 'visually-hidden'}>{label}</span>{' '}
    </>
  )
}
