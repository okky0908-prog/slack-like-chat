import { useMutation, useMutationState, useQueryClient } from '@tanstack/react-query'
import { useRef } from 'react'
import { sendPost, type Attachment, type Post, type PostResult } from './api/client'

/** 投稿を送る操作の名前。ログアウトのときに、送れていない投稿を消すのにも使う（lib/auth） */
export const SEND_POST_KEY = ['sendPost'] as const

interface Outgoing {
  /** 投稿ごとの ID。送り直しても同じものを使い、サーバーで1件にまとめる（AC-F30-4） */
  clientPostId: string
  body: string
  attachments: Attachment[]
  /** 送ったときに反映済みだった番号。これより後の自分の投稿が、届いた本人とみなせる */
  afterSeq: number
}

const idsOf = (attachments: Attachment[]) => attachments.map((a) => a.id)

/** まだ一覧に入っていない、自分の投稿 */
export interface UnsentPost {
  clientPostId: string
  body: string
  attachments: Attachment[]
  /** 送ろうとした時刻（ISO 8601） */
  submittedAt: string
  failed: boolean
}

/**
 * 送信中と、送信に失敗した投稿（docs/features.md F-30）。
 * TanStack Query の操作の記録（mutation）に置くので、ほかのチャンネルへ行って戻っても残る。再読み込みすると消える
 */
export function useOutbox(
  conversationId: number,
  /** スレッドなら、元の投稿の ID。本体なら null */
  rootId: number | null,
  onSent: (result: PostResult) => void,
  onFailed: (error: Error) => void,
) {
  const queryClient = useQueryClient()
  const mutationKey = [...SEND_POST_KEY, conversationId, rootId]
  /** 応答が届いた自分の投稿の、一番新しい番号。1件ずつ送るので、送信中の投稿はこれより後になる */
  const sentSeq = useRef(0)
  const { mutate } = useMutation({
    mutationKey,
    mutationFn: ({ clientPostId, body, attachments }: Outgoing) =>
      sendPost(conversationId, {
        clientPostId,
        body,
        parentId: rootId,
        attachmentIds: idsOf(attachments),
      }),
    // 書いた順に並ぶように、本体・スレッドごとに1件ずつ送る
    scope: { id: `sendPost-${conversationId}-${rootId}` },
    // 切れているときは待たずに失敗にし、送り直せるようにする
    networkMode: 'always',
    // 失敗した投稿を、時間がたっても消さない
    gcTime: Infinity,
    onError: onFailed,
    onSuccess: (result, { clientPostId }) => {
      sentSeq.current = result.post.seq
      onSent(result)
      // 一覧に入ったので、送れた記録は消す
      forget(clientPostId)
    },
  })
  const records = useMutationState({
    filters: { mutationKey },
    select: ({ state }) => ({
      outgoing: state.variables as Outgoing,
      submittedAt: state.submittedAt,
      failed: state.status === 'error',
    }),
  })

  function forget(clientPostId: string) {
    const cache = queryClient.getMutationCache()
    const mutation = cache.find({
      mutationKey,
      predicate: (m) => (m.state.variables as Outgoing).clientPostId === clientPostId,
    })
    if (mutation) {
      cache.remove(mutation)
    }
    return mutation?.state.variables as Outgoing | undefined
  }

  /**
   * 一覧の下に出す投稿。応答より先に知らせが届くと、同じ投稿が一覧にも入るので、その間は出さない。
   * 知らせには clientPostId がないので、送ったあとに増えた自分の投稿のうち、本文と添付が同じものを本人とみなす
   */
  function unsent(posts: Post[], me: number): UnsentPost[] {
    const taken = new Set<number>()
    return records.flatMap(({ outgoing, submittedAt, failed }) => {
      const arrived =
        !failed &&
        posts.find(
          (p) =>
            p.authorId === me &&
            p.seq > Math.max(outgoing.afterSeq, sentSeq.current) &&
            p.body === outgoing.body &&
            String(idsOf(p.attachments)) === String(idsOf(outgoing.attachments)) &&
            !taken.has(p.id),
        )
      if (arrived) {
        taken.add(arrived.id)
        return []
      }
      return [
        {
          clientPostId: outgoing.clientPostId,
          body: outgoing.body,
          attachments: outgoing.attachments,
          submittedAt: new Date(submittedAt).toISOString(),
          failed,
        },
      ]
    })
  }

  return {
    unsent,
    send: (body: string, attachments: Attachment[], afterSeq: number) =>
      mutate({ clientPostId: crypto.randomUUID(), body, attachments, afterSeq }),
    resend: (clientPostId: string) => {
      const outgoing = forget(clientPostId)
      if (outgoing) {
        mutate(outgoing)
      }
    },
    cancel: (clientPostId: string) => void forget(clientPostId),
  }
}
