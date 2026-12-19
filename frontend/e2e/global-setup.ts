/**
 * 流す前に、振り分け役（8080）の後ろにサーバーが2台いることを確かめる（docs/test-plan.md 3.3）。
 *
 * 8080 で1台だけの bootRun が動いていると、Playwright はそれを使ってしまい、「別のサーバーにつながっていても届く」を確かめられない。
 * 振り分け役は答えたサーバーを X-Upstream で返し、リクエストごとに交互に送るので、2回続けて聞けば2台の名前がそろう。
 * nginx は振り分け先をリクエストごとに選ぶので、fetch が同じ接続を使い回しても交互になる（curl で1本の接続を使い回して確かめた）
 */
export default async function globalSetup() {
  const upstreams = new Set<string>()
  for (let i = 0; i < 2; i++) {
    const response = await fetch('http://localhost:8080/api/health')
    const upstream = response.headers.get('x-upstream')
    if (!response.ok || upstream === null) {
      throw new Error(
        '8080 が振り分け役ではありません。bootRun の1台が動いていれば止めてから流してください（README の「アプリの起動」）',
      )
    }
    upstreams.add(upstream)
  }
  if (upstreams.size !== 2) {
    throw new Error(
      `振り分け役の後ろに2台いません（答えたサーバー：${[...upstreams].join('、')}）。` +
        '2台構成の一部だけが動いているときは、docker compose --profile servers stop で止めてから流してください（Playwright が起動し直す）',
    )
  }
}
