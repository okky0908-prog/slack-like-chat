import { useQuery } from '@tanstack/react-query'
import { ApiError, getPost, type Post } from './api/client'

/** URL の `?thread=`・`?post=` の値。番号でなければ null */
export function idParam(value: string | null): number | null {
  const id = Number(value)
  return Number.isSafeInteger(id) && id > 0 ? id : null
}

/** `?post=` の投稿の場所を調べる（docs/screens.md 2.1）。ほかの会話のものは、ないものとして扱う */
export function usePostTarget(conversationId: number, postId: number | null) {
  const query = useQuery({
    queryKey: ['post', conversationId, postId],
    queryFn: async (): Promise<Post> => {
      const { post } = await getPost(postId!)
      if (post.conversationId !== conversationId) {
        throw new ApiError(404, 'NOT_FOUND')
      }
      return post
    },
    enabled: postId !== null,
    // 場所は変わらないので、開いている間は調べ直さない。開き直したら調べる
    staleTime: Infinity,
    gcTime: 0,
  })
  return {
    post: query.data ?? null,
    pending: postId !== null && query.isPending,
    error: postId === null ? null : query.error,
  }
}
