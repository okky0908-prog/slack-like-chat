import { useEffect, useRef, useState } from 'react'
import {
  cancelAttachment,
  completeAttachment,
  issueAttachment,
  type Attachment,
} from './api/client'
import { putFile } from './api/upload'
import {
  ATTACHMENTS_MAX,
  fileError,
  TOO_MANY_ATTACHMENTS_MESSAGE,
  uploadErrorMessage,
} from './attachments'
import { measure } from './measure'

/** 投稿に付けるために送っているファイル */
export interface Upload {
  key: number
  file: File
  /** 送った割合（0〜1） */
  progress: number
  /** 失敗した理由 */
  error: string | null
  /** 送り終えて、サーバーが確かめたもの */
  attachment: Attachment | null
}

/** 1つのファイルの、送る操作 */
interface Run {
  controller: AbortController
  /** サーバーに作った行。取り消すときに消す */
  id: number | null
}

export type Uploads = ReturnType<typeof useUploads>

/** 入力欄に付けたファイル（F-35）。選んだらすぐに送る。投稿しないまま画面を離れたら、送ったものも消す */
export function useUploads(conversationId: number) {
  const [items, setItems] = useState<Upload[]>([])
  /** 付けられなかった理由 */
  const [errors, setErrors] = useState<string[]>([])
  /** 付けているファイルの操作。失敗したものも、取り消すまで残す */
  const runs = useRef(new Map<number, Run>())
  const lastKey = useRef(0)

  function patch(key: number, change: Partial<Upload>) {
    setItems((current) => current.map((u) => (u.key === key ? { ...u, ...change } : u)))
  }

  async function start(key: number, file: File) {
    const run: Run = { controller: new AbortController(), id: null }
    const { signal } = run.controller
    runs.current.set(key, run)
    try {
      const size = await measure(file)
      if (signal.aborted) {
        return
      }
      const { id, uploadUrl } = await issueAttachment(conversationId, {
        fileName: file.name,
        contentType: file.type,
        byteSize: file.size,
        width: size?.width ?? null,
        height: size?.height ?? null,
      })
      run.id = id
      if (signal.aborted) {
        // 発行を待つ間に取り消された
        forget(run)
        return
      }
      await putFile(uploadUrl, file, (progress) => patch(key, { progress }), signal)
      const attachment = await completeAttachment(id)
      patch(key, { attachment })
    } catch (error) {
      patch(key, { error: uploadErrorMessage(error) })
    }
  }

  function discard(key: number) {
    const run = runs.current.get(key)
    if (run) {
      runs.current.delete(key)
      run.controller.abort()
      forget(run)
    }
  }

  useEffect(() => {
    const current = runs.current
    return () => {
      for (const run of current.values()) {
        run.controller.abort()
        forget(run)
      }
      current.clear()
    }
  }, [])

  return {
    items,
    errors,
    /** 送っている途中か、失敗したものがある。投稿できない */
    isBlocked: items.some((u) => u.attachment === null),
    attachments: items.flatMap((u) => u.attachment ?? []),
    add(files: File[]) {
      const reasons = files.flatMap((file) => {
        const error = fileError(file)
        return error === null ? [] : [`${file.name}：${error}`]
      })
      const usable = files.filter((file) => fileError(file) === null)
      const room = ATTACHMENTS_MAX - runs.current.size
      if (usable.length > room) {
        reasons.push(TOO_MANY_ATTACHMENTS_MESSAGE)
      }
      setErrors(reasons)
      const added = usable.slice(0, room).map((file) => {
        lastKey.current += 1
        return { key: lastKey.current, file, progress: 0, error: null, attachment: null }
      })
      setItems((current) => [...current, ...added])
      for (const { key, file } of added) {
        void start(key, file)
      }
    },
    remove(key: number) {
      discard(key)
      setItems((current) => current.filter((u) => u.key !== key))
      setErrors([])
    },
    retry({ key, file }: Upload) {
      discard(key)
      patch(key, { progress: 0, error: null })
      void start(key, file)
    },
    /** 投稿に渡したあと。送ったものは消さない */
    clear() {
      runs.current.clear()
      setItems([])
      setErrors([])
    },
  }
}

/** サーバーに作った行を消す。消せなくても、24時間で消える（AC-F35-7） */
function forget(run: Run) {
  if (run.id !== null) {
    cancelAttachment(run.id).catch(() => {})
  }
}
