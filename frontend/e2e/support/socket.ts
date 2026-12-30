import { expect, type Page } from '@playwright/test'

export const OFFLINE = 'つながっていません。つなぎ直しています'

/** WebSocket を切ったり、知らせだけを捨てたりできるようにする。開く前に呼ぶ */
export async function controlSocket(page: Page) {
  let blocked = false
  let muted = false
  let readies = 0
  let drops: (() => Promise<void>)[] = []
  await page.routeWebSocket('**/ws', (ws) => {
    if (blocked) {
      void ws.close({ code: 1012 })
      return
    }
    const server = ws.connectToServer()
    server.onMessage((message) => {
      if (String(message).includes('"type":"ready"')) {
        readies += 1
      }
      if (!(muted && String(message).includes('"type":"post.changed"'))) {
        ws.send(message)
      }
    })
    drops.push(async () => {
      await server.close()
      await ws.close({ code: 1012 })
    })
  })
  return {
    ready: () => expect.poll(() => readies, { timeout: 15_000 }).toBeGreaterThanOrEqual(1),
    cut: async () => {
      blocked = true
      const now = drops
      drops = []
      await Promise.all(now.map((drop) => drop()))
      await expect(page.getByText(OFFLINE)).toBeVisible()
    },
    restore: () => {
      blocked = false
    },
    mute: () => {
      muted = true
    },
  }
}

/** 今の WebSocket が、振り分け役の後ろのどちらのサーバーにつながっているか。開く前に呼ぶ */
export async function watchServer(page: Page) {
  let server: string | undefined
  const session = await page.context().newCDPSession(page)
  await session.send('Network.enable')
  session.on('Network.webSocketHandshakeResponseReceived', ({ response }) => {
    // Vite の開発サーバーの WebSocket には、このヘッダーがない
    server = new Headers(response.headers).get('x-upstream') ?? server
  })
  return () => server
}
