import { defineConfig, devices } from '@playwright/test'

/**
 * E2E テスト（npm run test:e2e。docs/test-plan.md 3.3）。本物のブラウザで、画面 → 振り分け役 → サーバー2台 → DB・Valkey まで全部本物で通す。
 *
 * - サーバーは手元の2台構成（compose.yaml の profile servers。振り分け役が 8080）。動いていなければ、jar を作ってから起動し、終わったら止める。
 *   動いていれば、それを使う
 * - 画面は Vite の開発サーバー（5173）。/api と /ws を 8080 へ中継する。サーバーが受け付ける接続元（APP_ORIGIN）と同じ
 * - 流す前に、振り分け役の後ろに2台いることを確かめる（e2e/global-setup.ts）
 * - DB は開発と共有なので、テストごとに違うユーザーとワークスペースを作る（段階1 から）
 */
export default defineConfig({
  testDir: 'e2e',
  testMatch: '**/*.spec.ts',
  globalSetup: './e2e/global-setup.ts',
  // DB を共有しているので、順番に1つずつ動かす（たまに落ちることを減らす。前回と同じ）
  workers: 1,
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: 'http://localhost:5173',
    locale: 'ja-JP',
    timezoneId: 'Asia/Tokyo',
    // 失敗したときに原因を追えるよう、やり直したときの操作の記録を残す
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    {
      // 裏に回さずに（-d・--wait を付けずに）起動したままにする。終わったら Playwright が止め、コンテナも止まる
      command:
        '(cd backend && ./gradlew bootJar -q) && docker compose --profile servers up --build',
      cwd: '..',
      url: 'http://localhost:8080/api/health',
      reuseExistingServer: true,
      // 終わるときは Ctrl+C と同じ合図を送り、compose がコンテナを止め終えるまで待つ（既定は強制終了で、コンテナが残る）
      gracefulShutdown: { signal: 'SIGINT', timeout: 60_000 },
      // jar とイメージを作り、コンテナを起動するので長めに待つ
      timeout: 600_000,
      stdout: 'ignore',
      stderr: 'pipe',
    },
    {
      command: 'npm run dev',
      url: 'http://localhost:5173',
      // 開発サーバーは中継するだけなので、動いていればそのまま使う
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
    },
  ],
})
