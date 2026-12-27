import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ApiError, getMe } from '../lib/api/client'
import { expireLogin, isSigningOut } from '../lib/auth'
import { RealtimeContext, type RealtimeListener } from '../lib/realtime/context'
import { startConnection, type ConnectionStatus } from '../lib/realtime/connection'
import { openStomp, type StompSocket } from '../lib/realtime/stomp'
import { TypingContext, useTypingSender } from '../lib/typing'
import styles from './RealtimeConnection.module.css'
import { RealtimeUpdates } from './RealtimeUpdates'

/** つながったまま知らせが届かなかったときの備えに、取りこぼしを確かめる間隔（AC-F40-2） */
const CATCH_UP_INTERVAL_MS = 60_000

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
 * ログインの要る画面をまとめて包む RequireAuth に置くので、画面を移っても、つないだままになる。
 * 届いた知らせは、中の画面が useRealtime で受け取る
 */
export function RealtimeConnection({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient()
  const [status, setStatus] = useState<ConnectionStatus>('connecting')
  const socket = useRef<StompSocket | null>(null)
  const sendTyping = useTypingSender(socket)
  const listeners = useRef(new Set<RealtimeListener>())
  const subscribe = useMemo(
    () => (listener: RealtimeListener) => {
      listeners.current.add(listener)
      return () => {
        listeners.current.delete(listener)
      }
    },
    [],
  )

  useEffect(() => {
    const catchUp = () => {
      for (const listener of listeners.current) {
        listener.onCatchUp()
      }
    }
    // 裏のタブでは知らせもタイマーも遅れるので、表に戻ったらすぐ確かめる
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        catchUp()
      }
    }
    const timer = setInterval(catchUp, CATCH_UP_INTERVAL_MS)
    document.addEventListener('visibilitychange', onVisibilityChange)
    const stop = startConnection({
      open: (handlers) => (socket.current = openStomp(handlers)),
      isLoggedIn,
      isSigningOut: () => isSigningOut(queryClient),
      onStatus: setStatus,
      onEvent: (event) => {
        for (const listener of listeners.current) {
          listener.onEvent(event)
        }
      },
      onCatchUp: catchUp,
      onSignedOut: () => expireLogin(queryClient),
    })
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisibilityChange)
      stop()
    }
  }, [queryClient])

  return (
    <RealtimeContext value={subscribe}>
      <ConnectionBar status={status} />
      <RealtimeUpdates />
      <TypingContext value={sendTyping}>{children}</TypingContext>
    </RealtimeContext>
  )
}

function ConnectionBar({ status }: { status: ConnectionStatus }) {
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
