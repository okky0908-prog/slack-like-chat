import { useEffect } from 'react'
import { unreadLabel } from './unread'

let title = ''
let count = 0

function show() {
  document.title = count > 0 ? `(${unreadLabel(count)}) ${title}` : title
}

/** ブラウザのタブの題名 */
export function setTitle(next: string) {
  title = next
  show()
}

/** 題名の前に出す、未読の数（docs/features.md 6章）。この部品を出している間だけ付ける */
export function useTitleCount(next: number) {
  useEffect(() => {
    count = next
    show()
    return () => {
      count = 0
      show()
    }
  }, [next])
}
