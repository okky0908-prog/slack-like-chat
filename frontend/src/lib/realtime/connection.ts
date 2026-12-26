/** サーバーからの知らせ（docs/api.md 4.3）。中身は種類ごとに違うので、受け取る側が決める */
export interface RealtimeEvent {
  type: string
  data: unknown
}

export interface SocketHandlers {
  /** CONNECTED が届き、購読を送った */
  onConnected: () => void
  onEvent: (event: RealtimeEvent) => void
  /** STOMP の ERROR が届いた */
  onError: (message: string) => void
  onClosed: (code: number) => void
}

/** 1本の接続。切れたら捨て、つなぎ直すときは新しく作る */
export interface Socket {
  /** 終わりを伝えて閉じる（画面を離れるとき） */
  close: () => void
  /** 返事を待たずに捨てる（通信が死んでいるかもしれないとき） */
  abort: () => void
}

/**
 * - connecting：初めてつないでいる（帯は出さない）
 * - open：つながっている
 * - offline：切れていて、つなぎ直している
 * - halted：つなぎ直しをやめた。再読み込みが要る
 */
export type ConnectionStatus = 'connecting' | 'open' | 'offline' | 'halted'

export interface ConnectionOptions {
  open: (handlers: SocketHandlers) => Socket
  /** `GET /api/me` で確かめる。切れていたら、ログインの画面へ移すのも呼ばれた側で行う */
  isLoggedIn: () => Promise<boolean>
  /** 自分でログアウト・退会をしている途中か */
  isSigningOut: () => boolean
  onStatus: (status: ConnectionStatus) => void
  onEvent?: (event: RealtimeEvent) => void
  /** 取りこぼしを確かめるとき（`ready`・`resync`） */
  onCatchUp: () => void
  /** ログインが消えて、サーバーから閉じられた */
  onSignedOut: () => void
  /** 0以上1未満の乱数。テストで差し替える */
  random?: () => number
}

/** ログインの状態が消えた（docs/api.md 4.4） */
const LOGGED_OUT = 4401
const CONNECT_TIMEOUT_MS = 10_000
const READY_TIMEOUT_MS = 5_000
const FIRST_WAIT_MS = 1_000
const LONGEST_WAIT_MS = 8_000
/** つながらないまま、この回数 ERROR が届いたら、つなぎ直しをやめる */
const MAX_ERRORS = 3

/**
 * つなぎ、切れたらつなぎ直し続ける（docs/test-plan.md 5.3 の状態遷移、docs/api.md 4.4）。返り値を呼ぶとやめる。
 * つなぎ直しを `@stomp/stompjs` に任せないのは、待ち時間に乱数を掛けることと、切れた理由で動きを変えることができないため
 */
export function startConnection(options: ConnectionOptions): () => void {
  const random = options.random ?? Math.random
  let stopped = false
  let socket: Socket | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  /** 続けて失敗した回数。待ち時間を延ばすのに使う */
  let failures = 0
  let errors = 0

  function connect() {
    let connected = false
    // 切れたあとに遅れて届くものを、次の接続のものと取り違えないように、接続ごとに覚える
    let ended = false
    const alive = () => !stopped && !ended

    const end = () => {
      ended = true
      clearTimeout(timer)
    }
    const giveUp = () => {
      end()
      opened.abort()
      wait()
    }

    timer = setTimeout(giveUp, CONNECT_TIMEOUT_MS)
    const opened = options.open({
      onConnected: () => {
        if (!alive()) {
          return
        }
        connected = true
        clearTimeout(timer)
        timer = setTimeout(giveUp, READY_TIMEOUT_MS)
      },
      onEvent: (event) => {
        if (!alive()) {
          return
        }
        if (event.type === 'ready') {
          clearTimeout(timer)
          failures = 0
          errors = 0
          options.onStatus('open')
          options.onCatchUp()
        } else if (event.type === 'resync') {
          options.onCatchUp()
        } else {
          options.onEvent?.(event)
        }
      },
      onError: (message) => {
        if (!alive()) {
          return
        }
        end()
        opened.abort()
        errors += 1
        console.warn(`WebSocket の ERROR（${errors}回目）: ${message}`)
        void checkLogin()
      },
      onClosed: (code) => {
        if (!alive()) {
          return
        }
        end()
        if (code === LOGGED_OUT && !options.isSigningOut()) {
          options.onSignedOut()
        } else if (connected) {
          wait()
        } else {
          // つながる前に断られた。ブラウザからは理由が見えないので、ログインを確かめる
          void checkLogin()
        }
      },
    })
    socket = opened
  }

  async function checkLogin() {
    options.onStatus('offline')
    // ログアウトの途中に確かめると 401 になり、「切れた」扱いになってしまう
    if (!options.isSigningOut() && !(await options.isLoggedIn())) {
      return
    }
    if (stopped) {
      return
    }
    if (errors >= MAX_ERRORS) {
      options.onStatus('halted')
      return
    }
    wait()
  }

  function wait() {
    options.onStatus('offline')
    // 1・2・4・8秒の、半分から全部のあいだ。全員が同時に戻って混み合うのを防ぐ
    const longest = Math.min(FIRST_WAIT_MS * 2 ** failures, LONGEST_WAIT_MS)
    failures += 1
    timer = setTimeout(connect, longest * (0.5 + random() / 2))
  }

  options.onStatus('connecting')
  connect()

  return () => {
    stopped = true
    clearTimeout(timer)
    socket?.close()
  }
}
