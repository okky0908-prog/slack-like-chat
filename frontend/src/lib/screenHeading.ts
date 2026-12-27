import { useEffect, useRef } from 'react'
import { setTitle } from './title'

/**
 * タブの題名を変え、画面（チャンネル）が変わったら見出しへフォーカスを移す（docs/screens.md 3.6）。
 * 名前の変更・公開の切替で題名だけが変わったときは、フォーカスを動かさない（D-03 を開いたまま変えるため）
 */
export function useScreenHeading(title: string, conversationId: number) {
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    setTitle(title)
  }, [title])
  useEffect(() => {
    heading.current!.focus()
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- 同じ部品のまま、別の会話に替わったときにも移す
  }, [conversationId])
  return heading
}
