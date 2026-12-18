import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { HomePage } from './pages/HomePage'
import './index.css'

// アプリの入口。画面の切り替え（React Router）とサーバーのデータ（TanStack Query）は、段階1 の3本目で足す
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <HomePage />
  </StrictMode>,
)
