import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useRef } from 'react'
import { Link, useNavigate } from 'react-router'
import { hasErrorCode, listMembers, openDm, type UserSummary } from '../lib/api/client'
import { useMe } from '../lib/auth'
import { dmKey, membersKey } from '../lib/dms'
import { useIsOnline } from '../lib/presence'
import { errorMessage, NOT_MEMBER_MESSAGE } from '../lib/messages'
import formStyles from './AuthLayout.module.css'
import { Avatar } from './Avatar'
import { OnlineMark } from './OnlineMark'
import { Dialog } from './Dialog'
import dialogStyles from './Dialog.module.css'
import styles from './PersonDialog.module.css'

/** 紹介する人。名前とアバターは、開いた場所に出ているものを使う */
export interface Person extends Pick<UserSummary, 'displayName' | 'avatarUrl'> {
  id: number
}

/**
 * D-08 人の紹介（docs/screens.md 4章）。ユーザーID とステータスは、メンバー一覧から読む。
 * 一覧にいなければ、いなくなった人なので、名前だけを出す
 */
export function PersonDialog({
  workspaceId,
  person,
  onClose,
}: {
  workspaceId: number
  person: Person
  onClose: () => void
}) {
  const me = useMe().data
  const isOnline = useIsOnline(workspaceId)
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const close = useRef<HTMLButtonElement>(null)
  const members = useQuery({
    queryKey: membersKey(workspaceId),
    queryFn: () => listMembers(workspaceId),
  })
  const member = members.data?.find((m) => m.id === person.id)
  const open = useMutation({
    mutationFn: () => openDm(workspaceId, person.id),
    onSuccess: (dm) => {
      queryClient.setQueryData(dmKey(dm.conversationId), dm)
      onClose()
      void navigate(`/w/${workspaceId}/d/${dm.conversationId}`)
    },
  })
  return (
    <Dialog title={person.displayName} onClose={onClose} initialFocus={close}>
      <div className={styles.person}>
        <Avatar displayName={person.displayName} avatarUrl={person.avatarUrl} size={64} />
        <div className={styles.about}>
          {member ? (
            <>
              <p className={styles.muted}>@{member.username}</p>
              <p className={styles.muted}>
                <OnlineMark online={isOnline(member.id)} text />
              </p>
              {member.statusText && <p>{member.statusText}</p>}
            </>
          ) : (
            <p className={styles.muted}>
              {members.isPending
                ? '読み込み中…'
                : members.isError
                  ? errorMessage(members.error)
                  : 'この人は、今はこのワークスペースにいません'}
            </p>
          )}
        </div>
      </div>
      {open.isError && (
        <p className={formStyles.error} role="alert">
          {hasErrorCode(open.error, 'NOT_FOUND') ? NOT_MEMBER_MESSAGE : errorMessage(open.error)}
        </p>
      )}
      <div className={dialogStyles.actions}>
        <button ref={close} type="button" className="button" onClick={onClose}>
          閉じる
        </button>
        {member &&
          (member.id === me?.id ? (
            <Link className="button button-primary" to="/settings/profile">
              プロフィールを編集
            </Link>
          ) : (
            <button
              type="button"
              className="button button-primary"
              disabled={open.isPending}
              onClick={() => open.mutate()}
            >
              メッセージを送る
            </button>
          ))}
      </div>
    </Dialog>
  )
}
