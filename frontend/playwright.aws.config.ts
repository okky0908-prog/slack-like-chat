import { defineConfig } from '@playwright/test'
import base from './playwright.config.ts'

/**
 * 公開の環境に E2E を流す（docs/infrastructure.md 3.4）。サーバーも画面も起動しない。
 * BASE_URL=https://….cloudfront.net npx playwright test -c playwright.aws.config.ts
 */
export default defineConfig({
  ...base,
  globalSetup: undefined,
  webServer: undefined,
  // テストごとに別のユーザーとワークスペースを作るので、ファイルどうしは並べて流せる
  workers: 3,
  // AWS までの往復があるので、たくさん投稿するテストは手元より長くかかる
  timeout: 90_000,
  use: { ...base.use, baseURL: process.env.BASE_URL },
})
