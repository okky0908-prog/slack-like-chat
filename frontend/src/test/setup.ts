// すべてのテストの前に読み込む（vite.config.ts の test.setupFiles）
// - jest-dom：「表示されているか」などの確認（toBeInTheDocument など）を使えるようにする
// - テストのたびに、描画した部品を片付ける（前のテストの部品が画面に残らないように）
import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { afterEach, vi } from 'vitest'
import { stompClients } from './fakeStomp'

// 本物の WebSocket につながない（docs/test-plan.md 8章）
vi.mock('@stomp/stompjs', () => import('./fakeStomp'))

// jsdom にない部品。大きさは変わらないので、何もしない
// （vi.stubGlobal だと、テストの後始末の vi.unstubAllGlobals で消えるので、直接入れる）
globalThis.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
}

afterEach(() => {
  cleanup()
  stompClients.length = 0
})

// jsdom は <dialog> の showModal・close を持たないので、開く・閉じるだけの代わりを置く。
// フォーカスを中に閉じ込めること・Esc で閉じることは、ブラウザの動きなので E2E で確かめる
if (typeof HTMLDialogElement.prototype.showModal !== 'function') {
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    if (this.hasAttribute('open')) {
      this.removeAttribute('open')
      this.dispatchEvent(new Event('close'))
    }
  }
}

// jsdom にはない
Element.prototype.scrollIntoView = () => {}
