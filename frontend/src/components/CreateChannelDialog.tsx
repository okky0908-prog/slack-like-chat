import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useId, useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router'
import { ApiError, createChannel, hasErrorCode } from '../lib/api/client'
import { refreshChannels } from '../lib/channels'
import {
  CHANNEL_NAME_TAKEN_MESSAGE,
  errorMessage,
  fieldErrorMessage,
  NOT_OWNER_MESSAGE,
} from '../lib/messages'
import { WORKSPACES_KEY } from '../lib/workspaces'
import formStyles from './AuthLayout.module.css'
import styles from './CreateChannelDialog.module.css'
import { Dialog } from './Dialog'
import dialogStyles from './Dialog.module.css'
import { TextField } from './TextField'

/**
 * D-02 チャンネルを作る（docs/screens.md D-02、F-20）。作ると、そのチャンネルを開く。
 * 名前と説明の決まりはサーバーが確かめ、理由を欄の下に出す（AC-F20-2。D-01 と同じく、欄に上限を付けない）
 */
export function CreateChannelDialog({
  workspaceId,
  onClose,
}: {
  workspaceId: number
  onClose: () => void
}) {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [isPrivate, setIsPrivate] = useState(false)
  const formErrorId = useId()
  const hintId = useId()
  const create = useMutation({
    mutationFn: () => createChannel(workspaceId, { name, description, isPrivate }),
    onSuccess: async (channel) => {
      await refreshChannels(queryClient, workspaceId)
      onClose()
      void navigate(`/w/${workspaceId}/c/${channel.conversationId}`)
    },
    onError: (error) => {
      if (hasErrorCode(error, 'FORBIDDEN')) {
        // 譲渡されて、オーナーでなくなっていた。役割（作るボタンを出すか）を読み直す
        void queryClient.invalidateQueries({ queryKey: WORKSPACES_KEY })
      }
    },
  })
  const { name: nameError, description: descriptionError } = channelFieldErrors(create.error)
  let formError = ''
  if (create.isError && nameError === undefined && descriptionError === undefined) {
    formError = hasErrorCode(create.error, 'FORBIDDEN')
      ? NOT_OWNER_MESSAGE
      : errorMessage(create.error)
  }

  const submit = (event: FormEvent) => {
    event.preventDefault()
    create.mutate()
  }

  return (
    <Dialog title="チャンネルを作る" onClose={onClose}>
      <form className={formStyles.form} onSubmit={submit} noValidate>
        <TextField
          label="名前"
          hint="1〜50文字。空白・#・@ は使えません。英字は小文字になります"
          autoComplete="off"
          value={name}
          onChange={(event) => setName(event.target.value)}
          error={nameError}
          describedBy={formError ? formErrorId : undefined}
        />
        <TextField
          label="説明"
          hint="250文字まで。なくてもかまいません"
          autoComplete="off"
          value={description}
          onChange={(event) => setDescription(event.target.value)}
          error={descriptionError}
        />
        <fieldset className={styles.visibility}>
          <legend>公開の範囲</legend>
          <label className={styles.option}>
            <input
              type="radio"
              name="visibility"
              checked={!isPrivate}
              onChange={() => setIsPrivate(false)}
              aria-describedby={`${hintId}-public`}
            />
            パブリック
          </label>
          <p id={`${hintId}-public`} className={formStyles.hint}>
            ワークスペースの全員が見つけて参加でき、過去の投稿も読めます
          </p>
          <label className={styles.option}>
            <input
              type="radio"
              name="visibility"
              checked={isPrivate}
              onChange={() => setIsPrivate(true)}
              aria-describedby={`${hintId}-private`}
            />
            プライベート
          </label>
          <p id={`${hintId}-private`} className={formStyles.hint}>
            招待された人だけが、あることを知り、読めます
          </p>
        </fieldset>
        <p id={formErrorId} className={formStyles.error} role="alert">
          {formError}
        </p>
        <div className={dialogStyles.actions}>
          <button type="button" className="button" onClick={onClose}>
            やめる
          </button>
          <button type="submit" className="button button-primary" disabled={create.isPending}>
            {create.isPending ? '作っています…' : '作る'}
          </button>
        </div>
      </form>
    </Dialog>
  )
}

/** 名前と説明の欄に出す理由。ほかの失敗なら、どちらも undefined */
function channelFieldErrors(error: unknown): { name?: string; description?: string } {
  if (hasErrorCode(error, 'CHANNEL_NAME_TAKEN')) {
    return { name: CHANNEL_NAME_TAKEN_MESSAGE }
  }
  if (!(error instanceof ApiError) || error.code !== 'VALIDATION_ERROR') {
    return {}
  }
  const code = (field: string) => error.fieldErrors.find((e) => e.field === field)?.code
  const name = code('name')
  const description = code('description')
  return {
    name: name && fieldErrorMessage('channelName', name),
    description: description && fieldErrorMessage('channelDescription', description),
  }
}
