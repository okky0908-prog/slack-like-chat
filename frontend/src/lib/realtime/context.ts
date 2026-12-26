import { createContext, useContext, useEffect, useRef } from 'react'
import type { RealtimeEvent } from './connection'

export interface RealtimeListener {
  onEvent: (event: RealtimeEvent) => void
  /** つながった・サーバーが取りこぼしを知らせた。取り直しが要る（docs/api.md 5.2） */
  onCatchUp: () => void
}

/** 知らせの受け取りを始める関数。返り値を呼ぶとやめる。値は components/RealtimeConnection が入れる */
export const RealtimeContext = createContext<(listener: RealtimeListener) => () => void>(
  () => () => {},
)

/** 開いている間だけ、サーバーからの知らせを受け取る */
export function useRealtime(listener: RealtimeListener) {
  const subscribe = useContext(RealtimeContext)
  const latest = useRef(listener)
  useEffect(() => {
    latest.current = listener
  })
  useEffect(
    () =>
      subscribe({
        onEvent: (event) => latest.current.onEvent(event),
        onCatchUp: () => latest.current.onCatchUp(),
      }),
    [subscribe],
  )
}
