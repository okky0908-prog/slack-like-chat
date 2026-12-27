import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type RefObject,
} from 'react'
import type { UserSummary } from './api/client'
import { useRealtime } from './realtime/context'
import type { PostChanged } from './realtime/posts'
import type { StompSocket } from './realtime/stomp'

/** 送る間隔（N-21）。サーバーは3秒たっていないものを捨てるので、届くまでの揺れの分だけ長くする */
const SEND_INTERVAL = 3200
/** 最後の知らせから、消すまでの時間 */
const SHOWN_FOR = 5000

/** 入力している場所。スレッドなら、元の投稿の ID を付ける */
export interface TypingPlace {
  conversationId: number
  rootPostId?: number
}

/** 打つたびに呼ぶものを返す。続けて打っても、決まった間隔に1回だけ送る */
export function useTypingSender(socket: RefObject<StompSocket | null>) {
  const waiting = useRef(false)
  return useCallback(
    (place: TypingPlace) => {
      if (!waiting.current) {
        waiting.current = true
        setTimeout(() => (waiting.current = false), SEND_INTERVAL)
        socket.current?.send('/app/typing', place)
      }
    },
    [socket],
  )
}

/** 値は components/RealtimeConnection が入れる */
export const TypingContext = createContext<(place: TypingPlace) => void>(() => {})

export const useSendTyping = () => useContext(TypingContext)

interface Typing extends TypingPlace {
  userId: number
  user: UserSummary
}

/** この場所で入力している人の文。だれもいなければ空文字 */
export function useTypingLabel({ conversationId, rootPostId }: TypingPlace, meId?: number) {
  const [people, setPeople] = useState<{ id: number; name: string }[]>([])
  const timers = useRef(new Map<number, ReturnType<typeof setTimeout>>())
  useEffect(() => {
    const running = timers.current
    return () => running.forEach(clearTimeout)
  }, [])

  function remove(id: number) {
    clearTimeout(timers.current.get(id))
    timers.current.delete(id)
    setPeople((now) => now.filter((p) => p.id !== id))
  }
  function add({ userId, user }: Typing) {
    clearTimeout(timers.current.get(userId))
    timers.current.set(
      userId,
      setTimeout(() => remove(userId), SHOWN_FOR),
    )
    const person = { id: userId, name: user.displayName }
    // 続けている人の場所は動かさない
    setPeople((now) =>
      now.some((p) => p.id === userId)
        ? now.map((p) => (p.id === userId ? person : p))
        : [...now, person],
    )
  }

  useRealtime({
    onEvent: ({ type, data }) => {
      if (type === 'typing') {
        const typing = data as Typing
        if (
          typing.conversationId === conversationId &&
          typing.rootPostId === rootPostId &&
          typing.userId !== meId
        ) {
          add(typing)
        }
      } else if (type === 'post.changed') {
        const { post } = data as PostChanged
        const isNewHere =
          post.conversationId === conversationId &&
          post.seq === post.changeSeq &&
          (post.parentId ?? undefined) === rootPostId
        if (isNewHere) {
          remove(post.authorId)
        }
      }
    },
    onCatchUp: () => {},
  })

  if (people.length > 2) {
    return '3人以上が入力中'
  }
  return people.length === 0 ? '' : `${people.map((p) => `${p.name}さん`).join('、')}が入力中`
}
