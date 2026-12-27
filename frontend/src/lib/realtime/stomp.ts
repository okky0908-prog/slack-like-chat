import { Client, TickerStrategy } from '@stomp/stompjs'
import { ensureCsrfToken } from '../api/client'
import type { RealtimeEvent, Socket, SocketHandlers } from './connection'

const HEARTBEAT_MS = 10_000
/** この時間、何も届かなければ切れたとみなす（docs/api.md 4.1、N-30） */
const SILENCE_MS = 20_000
/** 終了コードのない切断（ブラウザが通信の切断に付ける番号と同じ） */
const ABNORMAL_CLOSURE = 1006

/** この画面と同じ場所の `/ws`。http なら ws、https なら wss になる */
function socketUrl() {
  return `${window.location.origin.replace(/^http/, 'ws')}/ws`
}

/** 画面からも送れる接続 */
export interface StompSocket extends Socket {
  /** つながっていなければ、何もしない */
  send: (destination: string, body: unknown) => void
}

/** STOMP で1本つなぐ（docs/api.md 4.1）。つなぎ直しはしない（connection.ts が決める） */
export function openStomp(handlers: SocketHandlers): StompSocket {
  let closed = false
  let connected = false
  let silence: ReturnType<typeof setTimeout> | undefined

  const close = (force: boolean) => {
    closed = true
    clearTimeout(silence)
    void client.deactivate({ force })
  }
  const lost = (code: number) => {
    if (!closed) {
      close(true)
      handlers.onClosed(code)
    }
  }
  /**
   * 何かが届くたびに、20秒を数え直す。`@stomp/stompjs` の見張りは10秒ごとにしか確かめず、
   * 気づくのが最大30秒後になるので、自分で数える
   */
  const heard = () => {
    clearTimeout(silence)
    if (!closed) {
      silence = setTimeout(() => lost(ABNORMAL_CLOSURE), SILENCE_MS)
    }
  }

  const client = new Client({
    // STOMP の種類（v12.stomp など）は、部品がつなぐときに伝えるものと同じにする
    webSocketFactory: () => {
      const socket = new WebSocket(socketUrl(), ['v12.stomp', 'v11.stomp', 'v10.stomp'])
      socket.addEventListener('message', heard)
      return socket
    },
    beforeConnect: async () => {
      // 値を取れなくてもつなぎに行く。だめなら断られ、待ってからつなぎ直す
      const token = await ensureCsrfToken().catch(() => '')
      client.connectHeaders = { 'X-XSRF-TOKEN': token }
    },
    reconnectDelay: 0,
    heartbeatIncoming: HEARTBEAT_MS,
    heartbeatOutgoing: HEARTBEAT_MS,
    // 裏のタブではブラウザがタイマーを遅らせるので、心拍は Web Worker で送る
    heartbeatStrategy: TickerStrategy.Worker,
    onConnect: () => {
      connected = true
      heard()
      client.subscribe('/user/queue/events', (message) =>
        handlers.onEvent(JSON.parse(message.body) as RealtimeEvent),
      )
      handlers.onConnected()
    },
    onStompError: (frame) => handlers.onError(frame.headers.message),
    onWebSocketClose: (event: CloseEvent) => lost(event.code),
  })
  client.activate()

  return {
    close: () => close(false),
    abort: () => close(true),
    send: (destination, body) => {
      if (connected && !closed) {
        client.publish({
          destination,
          body: JSON.stringify(body),
          headers: { 'content-type': 'application/json' },
        })
      }
    },
  }
}
