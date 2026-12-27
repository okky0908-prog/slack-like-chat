import { act } from '@testing-library/react'
import type { StompConfig } from '@stomp/stompjs'

/**
 * テスト用の偽の STOMP の部品（docs/test-plan.md 8章）。`src/test/setup.ts` が `@stomp/stompjs` と置き換えるので、
 * 画面のテストは本物の WebSocket につながない。何もしなければ、つなぎ始めたまま何も届かない。
 * つなぐたびに `Client` が1つ作られ、`stompClients` に残る。テストは、そこへ CONNECTED・知らせ・切断を送り込む
 */
export const stompClients: Client[] = []

export class Client {
  readonly config: StompConfig
  connectHeaders: Record<string, string> = {}
  destination: string | null = null
  active = false
  /** 切る側が、返事を待たずに捨てたか */
  forced = false
  private receive: (message: { body: string }) => void = () => {}

  constructor(config: StompConfig) {
    this.config = config
    stompClients.push(this)
  }

  activate() {
    this.active = true
  }

  deactivate(options: { force?: boolean } = {}) {
    this.active = false
    this.forced = options.force ?? false
    return Promise.resolve()
  }

  subscribe(destination: string, receive: (message: { body: string }) => void) {
    this.destination = destination
    this.receive = receive
    return { id: 'sub-0', unsubscribe: () => {} }
  }

  /** 画面が送ったもの */
  readonly published: { destination: string; body: unknown }[] = []

  publish({ destination, body }: { destination: string; body: string }) {
    this.published.push({ destination, body: JSON.parse(body) })
  }

  /** サーバーから CONNECTED が届いた */
  connected() {
    act(() => this.config.onConnect?.({} as never))
  }

  /** 知らせが届いた */
  message(type: string, data: unknown = {}) {
    act(() => this.receive({ body: JSON.stringify({ type, data }) }))
  }

  /** つながって、購読が済んだ */
  ready() {
    this.connected()
    this.message('ready')
  }

  stompError(message: string) {
    act(() => this.config.onStompError?.({ headers: { message } } as never))
  }

  closed(code: number) {
    this.active = false
    act(() => this.config.onWebSocketClose?.({ code }))
  }
}

export const TickerStrategy = { Interval: 'interval', Worker: 'worker' }

/** いちばん新しい接続 */
export function lastStomp(): Client {
  const client = stompClients.at(-1)
  if (client === undefined) {
    throw new Error('まだつないでいない')
  }
  return client
}
