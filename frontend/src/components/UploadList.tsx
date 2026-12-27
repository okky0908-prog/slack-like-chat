import { useEffect, useRef } from 'react'
import type { Upload, Uploads } from '../lib/uploads'
import styles from './UploadList.module.css'

/** 入力欄に付けたファイル（docs/screens.md 3.3）。名前・進み具合・取り消すボタンを出す */
export function UploadList({ uploads, onRemoved }: { uploads: Uploads; onRemoved: () => void }) {
  return (
    <>
      {uploads.items.length > 0 && (
        <ul className={styles.list} aria-label="付けるファイル">
          {uploads.items.map((upload) => (
            <UploadItem
              key={upload.key}
              upload={upload}
              onRetry={() => uploads.retry(upload)}
              onRemove={() => {
                uploads.remove(upload.key)
                onRemoved()
              }}
            />
          ))}
        </ul>
      )}
      {uploads.errors.length > 0 && (
        <div role="alert" className={styles.error}>
          {uploads.errors.map((error) => (
            <p key={error}>{error}</p>
          ))}
        </div>
      )}
    </>
  )
}

function UploadItem({
  upload: { file, progress, error, attachment },
  onRetry,
  onRemove,
}: {
  upload: Upload
  onRetry: () => void
  onRemove: () => void
}) {
  return (
    <li className={styles.item} aria-label={file.name}>
      {file.type.startsWith('image/') ? (
        <Preview file={file} />
      ) : (
        <span className={styles.preview} aria-hidden="true">
          🎬
        </span>
      )}
      <div className={styles.main}>
        <span className={styles.name}>{file.name}</span>
        {error !== null ? (
          <span className={styles.failed}>
            <span role="alert">{error}</span>
            <button
              type="button"
              className="link-button"
              aria-label={`${file.name} を送り直す`}
              onClick={onRetry}
            >
              送り直す
            </button>
          </span>
        ) : (
          attachment === null && (
            <progress value={progress} max={1} aria-label={`${file.name} の進み具合`} />
          )
        )}
      </div>
      <button
        type="button"
        className={styles.remove}
        aria-label={`${file.name} を取り消す`}
        onClick={onRemove}
      >
        ✕
      </button>
    </li>
  )
}

/** 送る前の画像の見本 */
function Preview({ file }: { file: File }) {
  const image = useRef<HTMLImageElement>(null)
  useEffect(() => {
    const url = URL.createObjectURL(file)
    image.current!.src = url
    return () => URL.revokeObjectURL(url)
  }, [file])
  return <img ref={image} className={styles.preview} alt="" />
}
