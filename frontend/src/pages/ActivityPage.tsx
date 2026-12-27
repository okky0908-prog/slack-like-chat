import { useInfiniteQuery } from '@tanstack/react-query'
import { useEffect, useRef } from 'react'
import { useParams } from 'react-router'
import formStyles from '../components/AuthLayout.module.css'
import { PostLink } from '../components/PostLink'
import linkStyles from '../components/PostLink.module.css'
import { WithWorkspaces } from '../components/WithWorkspaces'
import { WorkspaceLayout } from '../components/WorkspaceLayout'
import { activityKey } from '../lib/activity'
import { listActivity, type Workspace } from '../lib/api/client'
import { useSidebar } from '../lib/channels'
import { errorMessage } from '../lib/messages'
import { placesOf } from '../lib/places'
import { setTitle } from '../lib/title'
import { findWorkspace } from '../lib/workspaces'
import { NotFoundPage } from './NotFoundPage'
import styles from './SearchPage.module.css'
import pageStyles from './WorkspacePages.module.css'

const KINDS = { mention: 'メンション', reply: '返信' }

/** S-24 の中身。一覧を見ただけでは既読にしない。押して、その投稿が表示されると既読になる */
function ActivityScreen({ workspace }: { workspace: Workspace }) {
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    setTitle(`メンションと返信 | ${workspace.name} | Slack風チャット`)
    // 画面を移ったら、見出しへフォーカスを移す（docs/screens.md 3.6）
    heading.current?.focus()
  }, [workspace.name])
  const sidebar = useSidebar(workspace.id)
  const places = placesOf(sidebar.data)
  const listed = useInfiniteQuery({
    queryKey: activityKey(workspace.id),
    queryFn: ({ pageParam }) => listActivity(workspace.id, pageParam),
    initialPageParam: undefined as number | undefined,
    getNextPageParam: (last) => (last.hasMore ? last.items.at(-1)?.post.id : undefined),
  })
  const pages = listed.data?.pages ?? []
  const isEmpty = pages.every((page) => page.items.length === 0)

  return (
    <>
      <header className={pageStyles.head}>
        <h1 ref={heading} tabIndex={-1}>
          メンションと返信
        </h1>
      </header>
      <div className={styles.body}>
        {listed.isPending || sidebar.isPending ? (
          <p className={pageStyles.muted}>読み込み中…</p>
        ) : isEmpty && !listed.isError ? (
          <p className={pageStyles.muted}>
            自分へのメンションと、参加したスレッドへの返信が、ここに出ます
          </p>
        ) : (
          <>
            {!isEmpty && (
              <ul className={linkStyles.list} aria-label="メンションと返信">
                {pages.flatMap((page) =>
                  page.items.map(({ kind, isUnread, post }) => (
                    <li key={post.id}>
                      <PostLink
                        workspaceId={workspace.id}
                        post={post}
                        author={page.users[post.authorId]}
                        place={places.find((p) => p.id === post.conversationId)}
                        kind={KINDS[kind]}
                        unread={isUnread}
                      />
                    </li>
                  )),
                )}
              </ul>
            )}
            {listed.error && (
              <p className={formStyles.error} role="alert">
                {errorMessage(listed.error)}
              </p>
            )}
            {(listed.isError || listed.hasNextPage) && (
              <div>
                <button
                  type="button"
                  className="button"
                  disabled={listed.isFetching}
                  onClick={() =>
                    void (listed.hasNextPage ? listed.fetchNextPage() : listed.refetch())
                  }
                >
                  {listed.isFetchingNextPage
                    ? '読み込み中…'
                    : listed.isError
                      ? 'もう一度試す'
                      : 'もっと見る'}
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </>
  )
}

/** S-24 メンションと返信（`/w/:workspaceId/activity`、F-51・F-53・F-54）。参加していないワークスペースは S-90 */
export function ActivityPage() {
  const { workspaceId } = useParams()
  return (
    <WithWorkspaces>
      {(workspaces) => {
        const workspace = findWorkspace(workspaces, workspaceId)
        return workspace ? (
          <WorkspaceLayout workspace={workspace} workspaces={workspaces}>
            <ActivityScreen key={workspace.id} workspace={workspace} />
          </WorkspaceLayout>
        ) : (
          <NotFoundPage />
        )
      }}
    </WithWorkspaces>
  )
}
