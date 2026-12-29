import { check } from 'k6'
import exec from 'k6/execution'
import http from 'k6/http'
import { Counter, Trend } from 'k6/metrics'
import { WebSocket } from 'k6/websockets'

/**
 * 負荷テスト（docs/test-plan.md 9.1、docs/non-functional.md 2章）。使い方は load/run.sh。
 * 200人がそれぞれ画面を1つ開いたときと同じように、WebSocket を1本つなぎ、投稿・既読・入力中を送り、ときどき場所を移る。
 * 全員が #general を開いているので、1件の投稿が全員に届き、全員が既読を送る（一番重い使われ方）
 */

const BASE = __ENV.BASE ?? 'http://localhost:8080'
const ORIGIN = __ENV.ORIGIN ?? 'http://localhost:5173'
const VUS = Number(__ENV.VUS ?? 200)
/** 全体で1秒に投稿する数 */
const POSTS_PER_SECOND = Number(__ENV.POSTS_PER_SECOND ?? 5)
/** ログインしてつなぎ終えるまで。この間は測らない（秒）。前半に散らしてログインするので、短くすると一斉のログインになる（docs/test-plan.md 9.1） */
const WARMUP = Number(__ENV.WARMUP ?? 90)
/** 番号が前後して届くのを待つ時間（ミリ秒） */
const SETTLE = 3000
/** 測る時間（秒） */
const DURATION = Number(__ENV.DURATION ?? 60)
const PASSWORD = 'correct horse'
const SEARCH_WORDS = ['会議', '資料', 'デザイン', '見積もり', '障害の原因']

/** 投稿してから、ほかの人に届くまで（N-01）。どの人も同じ機械の時計で測る */
const delivery = new Trend('delivery', true)
/** 届いた投稿の知らせの数と、番号の抜け（切れていないのに届かなかった知らせ） */
const delivered = new Counter('delivered')
const missed = new Counter('missed')
/** 閉じる直前で、まだ待っていた番号。抜けかどうかは分からない */
const unsettled = new Counter('unsettled')
const connected = new Counter('connected')
const disconnected = new Counter('disconnected')
/** 変えたあとに、変える前の名前が返った回数（docs/redis.md 6.2） */
const staleNames = new Counter('stale_names')
const checkedNames = new Counter('checked_names')

export const options = {
  scenarios: {
    people: {
      executor: 'per-vu-iterations',
      vus: VUS,
      iterations: 1,
      maxDuration: `${WARMUP + DURATION + 60}s`,
    },
  },
  // 測る間のものだけを数える。温める間は phase:warmup
  thresholds: {
    'delivery{phase:steady}': ['p(95)<1000'],
    'http_req_duration{phase:steady,kind:api}': ['p(95)<500'],
    'http_req_duration{phase:steady,kind:search}': ['p(95)<1000'],
    'http_req_duration{phase:steady,kind:unread}': ['p(95)<1000'],
    'http_req_failed{phase:steady}': ['rate<0.01'],
    // 名前ごとの数字を、結果に出すため
    ...Object.fromEntries(
      [
        'posts',
        'sidebar',
        'changes',
        'search',
        'read',
        'post',
        'members',
        'presence',
        'activity',
      ].map((name) => [`http_req_duration{phase:steady,name:${name}}`, ['p(95)<100000']]),
    ),
    'http_reqs{phase:steady}': ['count>0'],
    'delivered{phase:steady}': ['count>0'],
    'missed{phase:steady}': ['count<1'],
    stale_names: ['count<1'],
    connected: [`count==${VUS}`],
    disconnected: ['count<1'],
    checks: ['rate==1'],
  },
  summaryTrendStats: ['p(50)', 'p(95)', 'p(99)', 'max'],
}

export function setup() {
  return { begin: Date.now() + WARMUP * 1000 }
}

interface Sidebar {
  channels: { conversationId: number; name: string }[]
}

const between = (from: number, to: number) => from + Math.random() * (to - from)

export default function person({ begin }: { begin: number }) {
  const number = exec.vu.idInTest
  const end = begin + DURATION * 1000
  const tags = (name: string, kind = 'api') => ({
    name,
    kind,
    phase: Date.now() >= begin && Date.now() < end ? 'steady' : 'warmup',
  })
  const csrf = () => http.cookieJar().cookiesForURL(BASE)['XSRF-TOKEN']?.[0] ?? ''
  const get = (name: string, path: string, kind?: string) =>
    http.asyncRequest('GET', BASE + path, null, { tags: tags(name, kind) })
  const send = (name: string, method: 'POST' | 'PUT' | 'PATCH', path: string, body: object) =>
    http.asyncRequest(method, BASE + path, JSON.stringify(body), {
      headers: { 'Content-Type': 'application/json', 'X-XSRF-TOKEN': csrf() },
      tags: tags(name),
    })

  async function live() {
    // 一度に押し寄せないように、温める時間の前半に散らす
    await new Promise((resolve) => setTimeout(resolve, between(0, WARMUP * 500)))
    await get('health', '/api/health')
    const login = await send('login', 'POST', '/api/auth/login', {
      username: `load${String(number).padStart(4, '0')}`,
      password: PASSWORD,
    })
    if (!check(login, { ログインできた: (r) => r.status < 300 })) {
      return
    }
    await get('me', '/api/me')
    const [workspace] = (await get('workspaces', '/api/workspaces')).json() as { id: number }[]
    const { channels } = (
      await get('sidebar', `/api/workspaces/${workspace.id}/sidebar`, 'unread')
    ).json() as unknown as Sidebar
    connect(workspace.id, channels)
  }

  function connect(workspaceId: number, channels: Sidebar['channels']) {
    const general = channels[0].conversationId
    const cookies = http.cookieJar().cookiesForURL(BASE)
    const socket = new WebSocket(BASE.replace('http', 'ws') + '/ws', null, {
      headers: {
        Origin: ORIGIN,
        Cookie: Object.entries(cookies)
          .map(([name, [value]]) => `${name}=${value}`)
          .join('; '),
      },
    })
    const frame = (command: string, headers: Record<string, string>, body = '') =>
      socket.send(
        `${command}\n${Object.entries(headers)
          .map(([name, value]) => `${name}:${value}\n`)
          .join('')}\n${body}\0`,
      )
    const timers: number[] = []
    let closing = false
    /** #general の、届いた一番新しい番号と、既読を送った番号 */
    let seen = 0
    let read = 0

    const every = (from: number, to: number, action: () => Promise<unknown>) => {
      const next = () => {
        timers.push(
          setTimeout(
            () => {
              void action()
              next()
            },
            between(from, to) * 1000,
          ),
        )
      }
      next()
    }

    function start() {
      connected.add(1)
      // 投稿。打っている間に、入力中を送る
      const interval = VUS / POSTS_PER_SECOND
      every(interval * 0.5, interval * 1.5, async () => {
        const room = Math.random() < 0.8 ? general : channels[1].conversationId
        frame(
          'SEND',
          { destination: '/app/typing', 'content-type': 'application/json' },
          JSON.stringify({ conversationId: room }),
        )
        await send('post', 'POST', `/api/conversations/${room}/posts`, {
          clientPostId: crypto.randomUUID(),
          body: `sent=${Date.now()} 負荷テストの投稿です`,
        })
      })
      // 既読は1秒ごとにまとめる（N-20）
      every(1, 1, async () => {
        if (seen > read) {
          read = seen
          await send('read', 'PUT', `/api/conversations/${general}/read`, { seq: seen })
        }
      })
      // 場所を移る・開き直す
      every(10, 20, async () => {
        const room = channels[Math.floor(Math.random() * channels.length)].conversationId
        await Promise.all([
          get('sidebar', `/api/workspaces/${workspaceId}/sidebar`, 'unread'),
          get('posts', `/api/conversations/${room}/posts`),
        ])
      })
      every(40, 80, () =>
        get(
          'search',
          `/api/workspaces/${workspaceId}/search?q=${encodeURIComponent(
            SEARCH_WORDS[Math.floor(Math.random() * SEARCH_WORDS.length)],
          )}`,
          'search',
        ),
      )
      every(40, 80, () => get('members', `/api/workspaces/${workspaceId}/members`))
      every(40, 80, () => get('activity', `/api/workspaces/${workspaceId}/activity`))
      // 取りこぼしの確認（docs/api.md 5章）
      every(60, 60, () =>
        Promise.all([
          get('changes', `/api/conversations/${general}/changes?since=${seen}`),
          get('sidebar', `/api/workspaces/${workspaceId}/sidebar`, 'unread'),
          get('presence', `/api/workspaces/${workspaceId}/presence`),
        ]),
      )
      if (number <= 5) {
        // 前の改名が終わるまで、次を始めない（応答が遅いときに重なると、自分の次の改名を「古い名前」と数え間違える）
        let renaming = false
        every(3, 5, async () => {
          if (!renaming) {
            renaming = true
            await rename(general).finally(() => (renaming = false))
          }
        })
      }
    }

    /** 名前を変えた直後に、投稿の一覧（キャッシュを使う）が新しい名前を返すか */
    async function rename(room: number) {
      const displayName = `改名${Date.now()}`
      await send('rename', 'PATCH', '/api/me', { displayName })
      const posted = await send('post', 'POST', `/api/conversations/${room}/posts`, {
        clientPostId: crypto.randomUUID(),
        body: '改名しました',
      })
      if (!check(posted, { 改名のあとに投稿できた: (r) => r.status < 300 })) {
        return
      }
      const { post } = posted.json() as { post: { id: number; authorId: number } }
      const found = (await get('find', `/api/posts/${post.id}`)).json() as {
        users: Record<string, { displayName: string }>
      }
      checkedNames.add(1)
      if (found.users[post.authorId].displayName !== displayName) {
        staleNames.add(1)
      }
    }

    function receive(body: string) {
      const { type, data } = JSON.parse(body)
      if (type === 'ready') {
        start()
      } else if (type === 'post.changed') {
        const { phase } = tags('')
        const sent = /^sent=(\d+)/.exec(data.post.body ?? '')
        if (sent && data.post.seq === data.post.changeSeq) {
          delivery.add(Date.now() - Number(sent[1]), { phase })
        }
        if (data.conversationId === general) {
          delivered.add(1, { phase })
          if (!arrived.has(data.changeSeq)) {
            arrived.set(data.changeSeq, Date.now())
          }
          seen = Math.max(seen, data.changeSeq)
        }
      }
    }
    /** #general の、届いた番号と、届いた時刻 */
    const arrived = new Map<number, number>()

    /**
     * 届いていない番号を数える。2台から届くので、番号は少し前後する。
     * 後の番号が届いてから SETTLE たっても来ないものを抜けとし、閉じる直前でまだ待っていたものは分けて数える
     */
    function countMissing() {
      const last = Math.max(...arrived.keys())
      const first = Math.min(...arrived.keys())
      const closed = Date.now()
      let overtaken = closed
      for (let number = last; number >= first; number--) {
        const at = arrived.get(number)
        if (at !== undefined) {
          overtaken = Math.min(overtaken, at)
          continue
        }
        const waited = closed - overtaken
        ;(waited >= SETTLE ? missed : unsettled).add(1, { phase: 'steady' })
        console.warn(`届いていない番号 ${number}（最後は ${last}、閉じるまで ${waited}ms 待った）`)
      }
    }

    socket.onopen = () =>
      frame('CONNECT', {
        'accept-version': '1.2',
        'heart-beat': '10000,10000',
        'X-XSRF-TOKEN': csrf(),
      })
    socket.onmessage = (event) => {
      const text = String(event?.data)
      const command = text.slice(0, text.indexOf('\n'))
      if (command === 'CONNECTED') {
        timers.push(setInterval(() => socket.send('\n'), 10_000))
        frame('SUBSCRIBE', { id: '0', destination: '/user/queue/events' })
      } else if (command === 'MESSAGE') {
        receive(text.slice(text.indexOf('\n\n') + 2, text.lastIndexOf('\0')))
      } else if (command === 'ERROR') {
        console.error(text)
      }
    }
    socket.onclose = () => {
      timers.forEach((timer) => clearTimeout(timer))
      if (!closing) {
        disconnected.add(1)
      }
      if (arrived.size > 0) {
        countMissing()
      }
    }
    setTimeout(() => {
      closing = true
      socket.close()
    }, end - Date.now())
  }

  void live()
}
