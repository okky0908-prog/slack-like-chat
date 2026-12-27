import { useState } from 'react'
import type { Attachment } from '../lib/api/client'
import { attachmentUrl, frameSize } from '../lib/attachments'
import styles from './AttachmentList.module.css'
import { Dialog } from './Dialog'

/** 投稿の添付（docs/screens.md 3.2、F-35） */
export function AttachmentList({ attachments }: { attachments: Attachment[] }) {
  return (
    <div className={styles.list}>
      {attachments.map((a) => (
        <AttachmentItem key={a.id} attachment={a} />
      ))}
    </div>
  )
}

function AttachmentItem({ attachment }: { attachment: Attachment }) {
  const { id, kind, fileName } = attachment
  const [retry, setRetry] = useState(0)
  const [isBroken, setIsBroken] = useState(false)
  const [isOpen, setIsOpen] = useState(false)
  const src = attachmentUrl(id, retry)
  // 読み込む前から場所を取り、見ている位置をずらさない。狭い画面では、形を保って縮む
  const size = frameSize(attachment)
  const frame = { width: size.width, aspectRatio: `${size.width} / ${size.height}` }

  if (isBroken) {
    return (
      <p className={styles.broken} style={frame}>
        <span>{fileName} を読み込めませんでした</span>
        <button
          type="button"
          className="link-button"
          onClick={() => {
            setRetry((n) => n + 1)
            setIsBroken(false)
          }}
        >
          もう一度試す
        </button>
      </p>
    )
  }
  if (kind === 'video') {
    return (
      // oxlint-disable-next-line jsx-a11y/media-has-caption -- 利用者が送った動画で、字幕はない
      <video
        className={styles.media}
        style={frame}
        src={src}
        aria-label={fileName}
        controls
        preload="metadata"
        onError={() => setIsBroken(true)}
      />
    )
  }
  return (
    <>
      <button
        type="button"
        className={styles.imageButton}
        aria-label={`${fileName} を大きく見る`}
        onClick={() => setIsOpen(true)}
      >
        <img
          className={styles.media}
          style={frame}
          src={src}
          alt={fileName}
          width={size.width}
          height={size.height}
          onError={() => setIsBroken(true)}
        />
      </button>
      {isOpen && (
        // 画像を大きく見る（D-06）
        <Dialog title={fileName} wide onClose={() => setIsOpen(false)}>
          <img className={styles.large} src={src} alt={fileName} />
          <div className={styles.actions}>
            <a className="button" href={src} target="_blank" rel="noopener noreferrer">
              元の大きさで開く
            </a>
            <button type="button" className="button" onClick={() => setIsOpen(false)}>
              閉じる
            </button>
          </div>
        </Dialog>
      )}
    </>
  )
}
