import { useState } from 'react'
import { avatarInitial } from '../lib/avatar'
import styles from './Avatar.module.css'

interface Props {
  displayName: string
  avatarUrl: string | null
  /** 一辺の大きさ（px） */
  size?: number
}

/**
 * アバター（F-03）。画像がなければ、表示名の1文字目を出す。
 * 画像が読めない（壊れている・期限切れ など）ときも、1文字目に戻す。名前はいつも横に出すので、読み上げでは飛ばす
 */
export function Avatar({ displayName, avatarUrl, size = 36 }: Props) {
  // 読めなかった URL を覚える。アバターを変えて URL が変われば、もう一度読む
  const [failedUrl, setFailedUrl] = useState<string | null>(null)
  const showImage = avatarUrl !== null && avatarUrl !== failedUrl
  return (
    <span
      className={styles.avatar}
      style={{ width: size, height: size, fontSize: size * 0.45 }}
      aria-hidden="true"
      data-testid="avatar"
    >
      {showImage ? (
        <img src={avatarUrl} alt="" onError={() => setFailedUrl(avatarUrl)} />
      ) : (
        avatarInitial(displayName)
      )}
    </span>
  )
}
