import http from 'k6/http'
import { Counter } from 'k6/metrics'
import { WebSocket } from 'k6/websockets'

/**
 * 障害の試し（docs/infrastructure.md 6章）。1人が1秒ごとに投稿し、もう1人が受け取り続ける。
 * その間にサーバーや DB を止めて、止まっていた時間・失われた投稿・二重の投稿を測る。画面と同じように、
 * 失敗した投稿は同じ clientPostId で送り直し、WebSocket が切れたらつなぎ直して、取りこぼしを差分の API で補う。
 */

const BASE = __ENV.BASE ?? 'http://localhost:8080'
const ORIGIN = __ENV.ORIGIN ?? 'http://localhost:5173'
/** 投稿し続ける時間（秒） */
const DURATION = Number(__ENV.DURATION ?? 300)
/** 投稿し続ける時間が過ぎてから、残りの保存・配信・読み出しを待つ時間（秒）。過ぎたら諦める */
const GRACE = Number(__ENV.GRACE ?? 60)
const PASSWORD = 'correct horse'
const RUN = crypto.randomUUID().slice(0, 8)

/** 諦めるまでに、一度も保存できなかった投稿 */
const unsaved = new Counter('unsaved_posts')
const lost = new Counter('lost_posts')
const duplicated = new Counter('duplicated_posts')
const undelivered = new Counter('undelivered_posts')

export const options = {
  scenarios: {
    probe: {
      executor: 'per-vu-iterations',
      vus: 1,
      iterations: 1,
      maxDuration: `${DURATION + GRACE * 3 + 30}s`,
    },
  },
  thresholds: {
    unsaved_posts: ['count<1'],
    lost_posts: ['count<1'],
    duplicated_posts: ['count<1'],
    undelivered_posts: ['count<1'],
  },
}

interface Post {
  seq: number
  changeSeq: number
  body: string | null
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const seconds = (ms: number) => `${(ms / 1000).toFixed(1)}秒`
const clock = (at: number) => new Date(at).toISOString().slice(11, 19)
const log = (text: string) => console.log(`${clock(Date.now())} ${text}`)
/** 投稿の本文から、何番目の投稿かを読む。ほかの投稿なら null */
const numberOf = (post: Post) => {
  const found = new RegExp(`^probe=${RUN}:(\\d+)$`).exec(post.body ?? '')
  return found ? Number(found[1]) : null
}

/** ログインした1人。Cookie は人ごとに分ける */
function person(username: string) {
  const jar = new http.CookieJar()
  const csrf = () => jar.cookiesForURL(BASE)['XSRF-TOKEN']?.[0] ?? ''
  const request = (method: 'GET' | 'POST', path: string, body?: object) =>
    http.asyncRequest(method, BASE + path, body ? JSON.stringify(body) : null, {
      jar,
      timeout: '5s',
      headers: { 'Content-Type': 'application/json', 'X-XSRF-TOKEN': csrf() },
    })
  return {
    csrf,
    request,
    cookie: () =>
      Object.entries(jar.cookiesForURL(BASE))
        .map(([name, [value]]) => `${name}=${value}`)
        .join('; '),
    async login() {
      await request('GET', '/api/health')
      const response = await request('POST', '/api/auth/login', { username, password: PASSWORD })
      if (response.status >= 300) {
        throw new Error(`${username} がログインできない（${response.status}）`)
      }
    },
  }
}

export default async function probe() {
  const sender = person('load0001')
  const receiver = person('load0002')
  await sender.login()
  await receiver.login()
  const [workspace] = (await sender.request('GET', '/api/workspaces')).json() as { id: number }[]
  const { channels } = (
    await sender.request('GET', `/api/workspaces/${workspace.id}/sidebar`)
  ).json() as unknown as { channels: { conversationId: number }[] }
  const room = `/api/conversations/${channels[0].conversationId}`

  /** 番号ごとの、初めて送ろうとした時刻・保存できた時刻・届いた時刻 */
  const tried: number[] = []
  const saved: number[] = []
  const received: number[] = []
  let failedRequests = 0
  let reconnects = 0
  let longestDisconnect = 0
  let finished = false
  /** 受け取る人の、反映済みの変更番号。画面と同じく、番号が続いているときだけ進め、飛んだら差分を取る（抜けた分を取りに行けるように） */
  let seen = 0

  const take = (post: Post) => {
    const n = numberOf(post)
    if (n !== null) {
      received[n] ??= Date.now()
    }
  }
  const takeAll = (posts: Post[]) => {
    posts.forEach(take)
    seen = Math.max(seen, ...posts.map((post) => post.changeSeq))
  }

  /** 切れている間の投稿を取る。失敗したら、できるまでやり直す */
  async function catchUp() {
    for (;;) {
      if (finished) {
        return
      }
      const response = await receiver.request('GET', `${room}/changes?since=${seen}`)
      if (response.status === 200) {
        const { tooMany, posts } = response.json() as unknown as { tooMany: boolean; posts: Post[] }
        if (tooMany) {
          // 画面と同じく、最新の50件に入れ替える
          const latest = await receiver.request('GET', `${room}/posts`)
          if (latest.status !== 200) {
            continue
          }
          takeAll((latest.json() as unknown as { posts: Post[] }).posts)
        }
        takeAll(posts)
        return
      }
      await sleep(1000)
    }
  }

  let socket: WebSocket
  let disconnectedAt = 0
  let ready: () => void
  const firstReady = new Promise<void>((resolve) => (ready = resolve))

  function connect() {
    socket = new WebSocket(BASE.replace('http', 'ws') + '/ws', null, {
      headers: { Origin: ORIGIN, Cookie: receiver.cookie() },
    })
    let heartbeat = 0
    let lastHeard = Date.now()
    let closed = false
    const current = socket
    const lose = () => {
      if (closed) {
        return
      }
      closed = true
      clearInterval(heartbeat)
      if (finished) {
        return
      }
      if (disconnectedAt === 0) {
        disconnectedAt = Date.now()
        log('WebSocket が切れた')
      }
      setTimeout(connect, 1000)
    }
    const frame = (command: string, headers: string) => current.send(`${command}\n${headers}\n\n\0`)
    current.onopen = () =>
      frame(
        'CONNECT',
        `accept-version:1.2\nheart-beat:10000,10000\nX-XSRF-TOKEN:${receiver.csrf()}`,
      )
    current.onerror = lose
    current.onclose = lose
    current.onmessage = (event) => {
      lastHeard = Date.now()
      const text = String(event?.data)
      const command = text.slice(0, text.indexOf('\n'))
      if (command === 'CONNECTED') {
        heartbeat = setInterval(() => {
          current.send('\n')
          // 画面と同じく、サーバーから25秒何も届かなければ切れたとみなす
          if (Date.now() - lastHeard > 25_000) {
            current.close()
            lose()
          }
        }, 5_000)
        frame('SUBSCRIBE', 'id:0\ndestination:/user/queue/events')
      } else if (command === 'MESSAGE') {
        const { type, data } = JSON.parse(
          text.slice(text.indexOf('\n\n') + 2, text.lastIndexOf('\0')),
        )
        if (type === 'ready' || type === 'resync') {
          if (disconnectedAt > 0) {
            reconnects += 1
            longestDisconnect = Math.max(longestDisconnect, Date.now() - disconnectedAt)
            log(`つなぎ直した（${seconds(Date.now() - disconnectedAt)}）`)
            disconnectedAt = 0
          }
          if (seen > 0) {
            void catchUp()
          }
          ready()
        } else if (
          type === 'post.changed' &&
          `/api/conversations/${data.conversationId}` === room
        ) {
          take(data.post)
          if (seen === 0 || data.changeSeq === seen + 1) {
            seen = data.changeSeq
          } else if (data.changeSeq > seen) {
            void catchUp()
          }
        }
      }
    }
  }
  connect()
  await firstReady
  log(`始める（${RUN}）。ここから障害を起こしてよい`)

  const end = Date.now() + DURATION * 1000
  /** 1件を、保存できるまで送り直す */
  async function publish(n: number) {
    const clientPostId = crypto.randomUUID()
    tried[n] = Date.now()
    while (Date.now() < end + GRACE * 1000) {
      const response = await sender.request('POST', `${room}/posts`, {
        clientPostId,
        body: `probe=${RUN}:${n}`,
      })
      if (response.status === 201 || response.status === 200) {
        saved[n] = Date.now()
        if (saved[n] - tried[n] > 1000) {
          log(`投稿 ${n} の保存に ${seconds(saved[n] - tried[n])} かかった`)
        }
        return
      }
      if (failedRequests++ === 0 || saved.length < n) {
        log(`投稿 ${n} が失敗した（${response.status || response.error}）`)
      }
      await sleep(500)
    }
  }

  let count = 0
  while (Date.now() < end) {
    const next = Date.now() + 1000
    await publish(count++)
    await sleep(Math.max(0, next - Date.now()))
  }

  // 残りが届くのを待つ。画面と同じように、取りこぼしの確認もする
  const missing = () => saved.some((_, n) => received[n] === undefined)
  for (let i = 0; i < GRACE && missing(); i++) {
    await sleep(1000)
    if (i % 10 === 9) {
      await catchUp()
    }
  }

  // DB に残った投稿を、新しいほうからたどって数える
  const stored = new Map<number, number>()
  let before = ''
  for (let more = true, failures = 0; more;) {
    const response = await sender.request('GET', `${room}/posts${before}`)
    if (response.status !== 200) {
      if (++failures > GRACE) {
        throw new Error('保存された投稿を読めないので、数えられない')
      }
      await sleep(1000)
      continue
    }
    const { posts, hasBefore } = response.json() as unknown as { posts: Post[]; hasBefore: boolean }
    const numbers = posts.map(numberOf).filter((n) => n !== null)
    numbers.forEach((n) => stored.set(n, (stored.get(n) ?? 0) + 1))
    more = hasBefore && !numbers.includes(0) && posts.length > 0
    before = `?before=${posts[0]?.seq}`
  }
  finished = true
  socket!.close()

  const savedNumbers = saved.flatMap((at, n) => (at === undefined ? [] : [n]))
  const lostCount = savedNumbers.filter((n) => !stored.has(n)).length
  const duplicatedCount = [...stored.values()].filter((times) => times > 1).length
  const undeliveredCount = savedNumbers.filter((n) => received[n] === undefined).length
  unsaved.add(count - savedNumbers.length)
  lost.add(lostCount)
  duplicated.add(duplicatedCount)
  undelivered.add(undeliveredCount)
  const longest = (to: number[]) =>
    savedNumbers.reduce((max, n) => Math.max(max, (to[n] ?? tried[n]) - tried[n]), 0)
  console.log(
    [
      '',
      `投稿した数　　　　　　　　　　${count}（うち、諦めるまでに保存できなかった数 ${count - savedNumbers.length}）`,
      `投稿できなかった最も長い時間　${seconds(longest(saved))}（失敗したリクエスト ${failedRequests}件）`,
      `届くまでの最も長い時間　　　　${seconds(longest(received))}`,
      `WebSocket のつなぎ直し　　　　${reconnects}回（最も長い時間 ${seconds(longestDisconnect)}）`,
      `失われた投稿　　　　　　　　　${lostCount}件`,
      `二重の投稿　　　　　　　　　　${duplicatedCount}件`,
      `相手に届かなかった投稿　　　　${undeliveredCount}件`,
    ].join('\n'),
  )
}
