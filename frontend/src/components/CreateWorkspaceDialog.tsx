import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useId, useState, type FormEvent, type RefObject } from 'react'
import { useNavigate } from 'react-router'
import { ApiError, createWorkspace } from '../lib/api/client'
import { errorMessage, fieldErrorMessage } from '../lib/messages'
import { addWorkspace } from '../lib/workspaces'
import formStyles from './AuthLayout.module.css'
import { Dialog } from './Dialog'
import dialogStyles from './Dialog.module.css'
import { TextField } from './TextField'

/** 名前の欄の理由。名前のほかの失敗なら undefined */
function nameError(error: unknown): string | undefined {
  if (!(error instanceof ApiError) || error.code !== 'VALIDATION_ERROR') {
    return undefined
  }
  const field = error.fieldErrors.find((e) => e.field === 'name')
  return field && fieldErrorMessage('workspaceName', field.code)
}

/**
 * D-01 ワークスペースを作る（docs/screens.md 2章、F-10）。作ると、そのワークスペースの `#general` を開く（AC-F10-1）。
 * 名前の決まり（1〜50文字など）はサーバーが確かめ、理由を欄の下に出す（AC-F10-2）。51文字も送れるように、欄に上限を付けない
 */
export function CreateWorkspaceDialog({
  onClose,
  returnFocus,
}: {
  onClose: () => void
  /** 閉じたときにフォーカスを戻す先。開いたボタンが、開くと同時に消えるとき（メニューの中など）に渡す */
  returnFocus?: RefObject<HTMLElement | null>
}) {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const [name, setName] = useState('')
  const formErrorId = useId()
  const create = useMutation({
    mutationFn: createWorkspace,
    onSuccess: async (workspace) => {
      await addWorkspace(queryClient, workspace)
      onClose()
      void navigate(`/w/${workspace.id}/c/${workspace.generalChannelId}`)
    },
  })
  const fieldError = nameError(create.error)
  const formError = create.isError && fieldError === undefined ? errorMessage(create.error) : ''

  const submit = (event: FormEvent) => {
    event.preventDefault()
    create.mutate(name)
  }

  return (
    <Dialog title="ワークスペースを作る" onClose={onClose} returnFocus={returnFocus}>
      <form className={formStyles.form} onSubmit={submit} noValidate>
        <TextField
          label="名前"
          hint="1〜50文字。あとから変えられます"
          autoComplete="off"
          value={name}
          onChange={(event) => setName(event.target.value)}
          error={fieldError}
          describedBy={formError ? formErrorId : undefined}
        />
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
