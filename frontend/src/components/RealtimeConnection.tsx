import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { ApiError, getMe } from '../lib/api/client'
import { expireLogin, isSigningOut } from '../lib/auth'
import { SIDEBAR_KEY } from '../lib/channels'
import { startConnection, type ConnectionStatus } from '../lib/realtime/connection'
import { openStomp } from '../lib/realtime/stomp'
import styles from './RealtimeConnection.module.css'

/** ログインが続いているか。通信できないなど、確かめられないときは続いているとみなす */
async function isLoggedIn() {
  try {
    await getMe()
    return true
  } catch (error) {
    return !(error instanceof ApiError && error.code === 'UNAUTHENTICATED')
  }
}

/**
 * ログインしている間の WebSocket を1本だけ持ち、切れている間は画面の上に帯を出す（docs/screens.md 3.4、N-62）。
 * ログインの要る画面をまとめて包む RequireAuth に置くので、画面を移っても、つないだままになる
 */
export function RealtimeConnection() {
  const queryClient = useQueryClient()
  const [status, setStatus] = useState<ConnectionStatus>('connecting')

  useEffect(
    () =>
      startConnection({
        open: openStomp,
        isLoggedIn,
        isSigningOut: () => isSigningOut(queryClient),
        onStatus: setStatus,
        onCatchUp: () => void queryClient.invalidateQueries({ queryKey: SIDEBAR_KEY }),
        onSignedOut: () => expireLogin(queryClient),
      }),
    [queryClient],
  )

  if (status === 'offline') {
    return <output className={styles.bar}>つながっていません。つなぎ直しています</output>
  }
  if (status === 'halted') {
    return (
      <div className={styles.bar}>
        <output>つなぎ直せませんでした。画面を再読み込みしてください</output>
        <button type="button" className={styles.reload} onClick={() => window.location.reload()}>
          再読み込み
        </button>
      </div>
    )
  }
  return null
}
