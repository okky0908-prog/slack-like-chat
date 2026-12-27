import { useMutation } from '@tanstack/react-query'
import { useEffect, useRef, useState, type RefObject } from 'react'
import { setReaction, type Post, type PostResult } from './api/client'
import { postErrorMessage } from './messages'

/** 候補（docs/features.md F-36）。サーバーでの名前と、見せる絵文字 */
export const EMOJIS: Record<string, string> = {
  thumbs_up: '👍',
  heart: '❤️',
  joy: '😂',
  tada: '🎉',
  open_mouth: '😮',
  pray: '🙏',
}

export function hasReacted(post: Post, emoji: string, userId: number): boolean {
  return post.reactions.some((r) => r.emoji === emoji && r.userIds.includes(userId))
}

/**
 * 投稿の一覧の中の、リアクションの操作。候補を開くと一覧の高さが変わるので、一覧の側で状態を持つ（下に着いたまま付いていくため）
 *
 * @param list 投稿の一覧の要素。リアクションの丸いボタンが消えたとき、開くボタンへフォーカスを移す
 */
export function useReactions(
  list: RefObject<HTMLElement | null>,
  posts: Post[],
  meId: number,
  onResult: (result: PostResult) => void,
) {
  /** 候補を開いている投稿 */
  const [picking, setPicking] = useState<number | null>(null)
  /** 応答を待っているもの。続けて押しても、同じものを重ねて送らない */
  const waiting = useRef(new Set<string>())
  /** 外したもの。丸いボタンごと消えたら、フォーカスを移す */
  const removed = useRef<{ postId: number; emoji: string } | null>(null)
  const change = useMutation({
    mutationFn: ({ postId, emoji, on }: { postId: number; emoji: string; on: boolean }) =>
      setReaction(postId, emoji, on),
    networkMode: 'always',
    onSuccess: onResult,
    onSettled: (_result, _error, { postId, emoji }) => {
      waiting.current.delete(`${postId} ${emoji}`)
    },
  })

  const focusOpener = (postId: number) =>
    list.current
      ?.querySelector<HTMLElement>(`[data-post-id="${postId}"] [data-react]`)
      ?.focus({ preventScroll: true })

  useEffect(() => {
    const target = removed.current
    const post = posts.find((p) => p.id === target?.postId)
    if (target && !(post && hasReacted(post, target.emoji, meId))) {
      removed.current = null
      if (document.activeElement === document.body) {
        focusOpener(target.postId)
      }
    }
  })

  return {
    picking,
    toggle(post: Post, emoji: string) {
      const key = `${post.id} ${emoji}`
      if (waiting.current.has(key)) {
        return
      }
      waiting.current.add(key)
      const on = !hasReacted(post, emoji, meId)
      removed.current = on ? null : { postId: post.id, emoji }
      change.mutate({ postId: post.id, emoji, on })
    },
    togglePicker: (postId: number) => setPicking((now) => (now === postId ? null : postId)),
    /** 候補を閉じて、開いたボタンへフォーカスを戻す */
    closePicker(postId: number) {
      setPicking(null)
      focusOpener(postId)
    },
    errorOf: (postId: number) =>
      change.error && change.variables?.postId === postId ? postErrorMessage(change.error) : null,
  }
}
