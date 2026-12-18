import { render, screen } from '@testing-library/react'
import { expect, test } from 'vitest'
import { HomePage } from './HomePage'

// 段階0 の仮の画面。ログインの画面（S-01）ができたら、このファイルごと置き換える（段階1 の3本目）
test('アプリの名前を見出しに出す', () => {
  render(<HomePage />)

  expect(screen.getByRole('heading', { level: 1, name: 'Slack風チャット' })).toBeInTheDocument()
})
