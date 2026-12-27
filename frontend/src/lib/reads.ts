/** まとめて送る・取り直す間隔（N-20） */
const INTERVAL = 1000

/** 1つの会話の、読んだ位置を送る係（docs/api.md 2.6） */
export interface Reader {
  /** 開いたとき。サーバーが持っている位置 */
  start: (seq: number) => void
  /** この番号まで表示した */
  see: (seq: number) => void
  /** 送れなかったものがあれば、送り直す */
  retry: () => void
  /** 待たずに送る */
  flush: () => void
  /** 開き直すまで送らない（「ここから未読にする」）。送っている途中のものが終わるまで待つ */
  pause: () => Promise<void>
  resume: () => void
  isPaused: () => boolean
}

export function createReader(send: (seq: number) => Promise<unknown>): Reader {
  let seen = 0
  let sent = 0
  let paused = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let sending: Promise<void> = Promise.resolve()

  function schedule() {
    if (timer === undefined && !paused && seen > sent) {
      timer = setTimeout(flush, INTERVAL)
    }
  }

  function flush() {
    clearTimeout(timer)
    timer = undefined
    if (paused || seen <= sent) {
      return
    }
    const before = sent
    const seq = seen
    sent = seq
    sending = send(seq).then(
      () => {},
      () => {
        // そのあとに進んだ位置を送っていれば、それで足りる
        if (sent === seq) {
          sent = before
        }
      },
    )
  }

  return {
    start: (seq) => {
      seen = Math.max(seen, seq)
      sent = Math.max(sent, seq)
    },
    see: (seq) => {
      seen = Math.max(seen, seq)
      schedule()
    },
    retry: schedule,
    flush,
    pause: () => {
      paused = true
      clearTimeout(timer)
      timer = undefined
      return sending
    },
    resume: () => {
      paused = false
      schedule()
    },
    isPaused: () => paused,
  }
}

/** すぐに1回行い、続けて呼ばれたぶんは、1秒ごとに1回にまとめる */
export function throttle(run: () => void): () => void {
  let waiting = false
  let again = false
  function call() {
    if (waiting) {
      again = true
      return
    }
    waiting = true
    run()
    setTimeout(() => {
      waiting = false
      if (again) {
        again = false
        call()
      }
    }, INTERVAL)
  }
  return call
}
