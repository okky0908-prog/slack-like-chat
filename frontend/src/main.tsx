import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router'
import { AppRoutes } from './pages/AppRoutes'
import './index.css'

// アプリの入口。画面の切り替え（React Router）と、サーバーのデータ（TanStack Query）を用意する
const queryClient = new QueryClient({
  defaultOptions: {
    // 失敗した読み込みは、1回だけやり直す（ログインしていない 401 は lib/auth が null にするので、やり直さない）
    queries: { retry: 1, refetchOnWindowFocus: false },
  },
})

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <AppRoutes />
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
)
