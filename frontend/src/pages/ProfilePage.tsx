import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useId, useRef, useState, type ChangeEvent, type FormEvent } from 'react'
import formStyles from '../components/AuthLayout.module.css'
import { Avatar } from '../components/Avatar'
import { SettingsLayout } from '../components/SettingsLayout'
import { TextField } from '../components/TextField'
import { removeAvatar, updateProfile, uploadAvatar, type Me } from '../lib/api/client'
import { ME_KEY, useMe } from '../lib/auth'
import { avatarFileError } from '../lib/avatar'
import { errorMessage, fieldErrorMessage, fieldErrorMessages } from '../lib/messages'
import styles from './ProfilePage.module.css'

/** 自分の情報を、API が返した新しい値に入れ替える */
function useReplaceMe() {
  const queryClient = useQueryClient()
  return (me: Me) => queryClient.setQueryData(ME_KEY, me)
}

/**
 * アバター（選ぶ・外す）。選んだら、保存のボタンを待たずにすぐ送る（表示名・ステータスの保存とは別の API のため）。
 * 送る前に大きさだけを確かめ、形式はサーバーが中身で確かめる（AC-F03-4）
 */
function AvatarSection({ me }: { me: Me }) {
  const replaceMe = useReplaceMe()
  const inputRef = useRef<HTMLInputElement>(null)
  const [tooLarge, setTooLarge] = useState(false)
  const upload = useMutation({ mutationFn: uploadAvatar, onSuccess: replaceMe })
  const remove = useMutation({ mutationFn: removeAvatar, onSuccess: replaceMe })
  const failed = upload.isError ? upload.error : remove.isError ? remove.error : null
  const error = tooLarge
    ? fieldErrorMessage('file', 'TOO_LARGE')
    : failed === null
      ? ''
      : (fieldErrorMessages(failed).file ?? errorMessage(failed))
  const busy = upload.isPending || remove.isPending

  const choose = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    // 同じファイルを選び直しても change が起きるように、選んだものを空にしておく
    event.target.value = ''
    if (file === undefined) {
      return
    }
    remove.reset()
    const code = avatarFileError(file)
    setTooLarge(code !== null)
    if (code === null) {
      upload.mutate(file)
    } else {
      upload.reset()
    }
  }

  return (
    <section className={styles.avatarEdit} aria-labelledby="avatar-heading">
      <h2 id="avatar-heading" className="visually-hidden">
        アバター
      </h2>
      <Avatar displayName={me.displayName} avatarUrl={me.avatarUrl} size={72} />
      <div className={styles.buttons}>
        <input
          ref={inputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          className="visually-hidden"
          tabIndex={-1}
          aria-label="アバターの画像を選ぶ"
          onChange={choose}
        />
        <button
          type="button"
          className="button"
          disabled={busy}
          onClick={() => inputRef.current?.click()}
        >
          {upload.isPending ? '送っています…' : 'アバターを選ぶ'}
        </button>
        {me.avatarUrl !== null && (
          <button
            type="button"
            className="button"
            disabled={busy}
            onClick={() => {
              setTooLarge(false)
              upload.reset()
              remove.mutate()
            }}
          >
            アバターを外す
          </button>
        )}
      </div>
      <p className={formStyles.hint}>
        JPEG・PNG・WebP、5MB まで。なければ表示名の1文字目を出します
      </p>
      {error && (
        <p className={formStyles.error} role="alert">
          {error}
        </p>
      )}
    </section>
  )
}

/** 表示名・ステータス。項目ごとの違反は欄の下に、ほかの失敗はボタンの上に出す。入力は消さない */
function ProfileForm({ me }: { me: Me }) {
  const replaceMe = useReplaceMe()
  const formErrorId = useId()
  const nameRef = useRef<HTMLInputElement>(null)
  const statusRef = useRef<HTMLInputElement>(null)
  const [displayName, setDisplayName] = useState(me.displayName)
  const [statusText, setStatusText] = useState(me.statusText)
  const save = useMutation({
    mutationFn: updateProfile,
    onSuccess: (saved) => {
      replaceMe(saved)
      setDisplayName(saved.displayName)
      setStatusText(saved.statusText)
    },
    onError: (error) => {
      const fields = fieldErrorMessages(error)
      if (fields.displayName) {
        nameRef.current?.focus()
      } else if (fields.statusText) {
        statusRef.current?.focus()
      }
    },
  })
  const fields = fieldErrorMessages(save.error)
  const formError = save.isError && Object.keys(fields).length === 0 ? errorMessage(save.error) : ''
  // 保存したあとに書き換えたら、保存していない変更があるので、知らせを消す
  const saved =
    save.isSuccess && displayName === save.data.displayName && statusText === save.data.statusText

  const submit = (event: FormEvent) => {
    event.preventDefault()
    save.mutate({ displayName, statusText })
  }

  return (
    <form className={formStyles.form} onSubmit={submit} noValidate>
      <div className={formStyles.field}>
        <span>ユーザーID</span>
        <p>@{me.username}（変えられません）</p>
      </div>
      <TextField
        ref={nameRef}
        label="表示名"
        name="displayName"
        autoComplete="nickname"
        value={displayName}
        onChange={(e) => setDisplayName(e.target.value)}
        hint="1〜30文字"
        error={fields.displayName}
      />
      <TextField
        ref={statusRef}
        label="ステータス"
        name="statusText"
        autoComplete="off"
        value={statusText}
        onChange={(e) => setStatusText(e.target.value)}
        hint="100文字まで"
        error={fields.statusText}
        describedBy={formError ? formErrorId : undefined}
      />
      <p id={formErrorId} className={formStyles.error} role="alert">
        {formError}
      </p>
      <div className={styles.actions}>
        <button type="submit" className="button button-primary" disabled={save.isPending}>
          {save.isPending ? '保存中…' : '保存'}
        </button>
        {/* 保存は見て分からないので、知らせる（docs/screens.md 3.4） */}
        {saved && <output>保存しました</output>}
      </div>
    </form>
  )
}

/** S-30 プロフィールの設定（docs/screens.md）。ログインが要る画面の守りの内側なので、自分の情報は読めている */
export function ProfilePage() {
  const me = useMe().data as Me
  return (
    <SettingsLayout title="プロフィールの設定">
      <AvatarSection me={me} />
      <ProfileForm me={me} />
    </SettingsLayout>
  )
}
