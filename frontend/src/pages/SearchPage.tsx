import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router'
import formStyles from '../components/AuthLayout.module.css'
import { PostLink } from '../components/PostLink'
import linkStyles from '../components/PostLink.module.css'
import { WithWorkspaces } from '../components/WithWorkspaces'
import { WorkspaceLayout } from '../components/WorkspaceLayout'
import { listMembers, searchPosts, type Workspace } from '../lib/api/client'
import { useSidebar } from '../lib/channels'
import { membersKey } from '../lib/dms'
import { errorMessage, fieldErrorMessages } from '../lib/messages'
import { placesOf, type Place } from '../lib/places'
import { apiQuery, hasCondition, readConditions, toQuery } from '../lib/search'
import { findWorkspace } from '../lib/workspaces'
import { NotFoundPage } from './NotFoundPage'
import styles from './SearchPage.module.css'
import pageStyles from './WorkspacePages.module.css'
import { setTitle } from '../lib/title'

/** S-25 の中身。条件は URL に入れるので、戻っても同じ結果が出る */
function SearchScreen({ workspace }: { workspace: Workspace }) {
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    setTitle(`検索 | ${workspace.name} | Slack風チャット`)
    // 画面を移ったら、見出しへフォーカスを移す（docs/screens.md 3.6）
    heading.current?.focus()
  }, [workspace.name])

  const conditions = readConditions(params)
  const query = toQuery({ ...conditions })
  // 欄の値。URL が変わったら（戻る・条件を消す）、合わせ直す
  const [draft, setDraft] = useState(conditions)
  const [shownQuery, setShownQuery] = useState(query)
  if (shownQuery !== query) {
    setShownQuery(query)
    setDraft(conditions)
  }
  const field = (key: keyof typeof draft) => ({
    value: draft[key],
    onChange: (event: { target: { value: string } }) =>
      setDraft({ ...draft, [key]: event.target.value }),
  })

  const members = useQuery({
    queryKey: membersKey(workspace.id),
    queryFn: () => listMembers(workspace.id),
  })
  const sidebar = useSidebar(workspace.id)
  const places = placesOf(sidebar.data)
  const isKnownPerson = members.data?.some((m) => String(m.id) === draft.from)
  const isKnownPlace = places.some((p) => String(p.id) === draft.in)

  function submit(event: FormEvent) {
    event.preventDefault()
    const next = toQuery({ ...draft, q: draft.q.trim() })
    void navigate(`/w/${workspace.id}/search${next && `?${next}`}`)
  }

  return (
    <>
      <header className={pageStyles.head}>
        <h1 ref={heading} tabIndex={-1}>
          検索
        </h1>
      </header>
      <div className={styles.body}>
        <search>
          <form className={styles.form} onSubmit={submit}>
            <div className={styles.words}>
              <input type="search" aria-label="探す言葉" autoComplete="off" {...field('q')} />
              <button type="submit" className="button button-primary">
                検索
              </button>
            </div>
            <div className={styles.filters}>
              <label>
                投稿した人
                <select {...field('from')}>
                  <option value="">だれでも</option>
                  {draft.from && !isKnownPerson && <option value={draft.from}>指定した人</option>}
                  {members.data?.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.displayName}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                場所
                <select {...field('in')}>
                  <option value="">どこでも</option>
                  {draft.in && !isKnownPlace && <option value={draft.in}>指定した場所</option>}
                  {places.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                始まりの日
                <input type="date" {...field('after')} />
              </label>
              <label>
                終わりの日
                <input type="date" {...field('before')} />
              </label>
              {query && <Link to={`/w/${workspace.id}/search`}>条件を消す</Link>}
            </div>
          </form>
        </search>
        {!hasCondition(conditions) ? (
          <p className={pageStyles.muted}>本文の言葉で探せます</p>
        ) : sidebar.isPending ? (
          <p className={pageStyles.muted}>読み込み中…</p>
        ) : (
          <Results key={query} workspaceId={workspace.id} places={places} />
        )}
      </div>
    </>
  )
}

function Results({ workspaceId, places }: { workspaceId: number; places: Place[] }) {
  const [params] = useSearchParams()
  const conditions = readConditions(params)
  const found = useInfiniteQuery({
    queryKey: ['search', workspaceId, conditions],
    queryFn: ({ pageParam }) => searchPosts(workspaceId, apiQuery(conditions, pageParam)),
    initialPageParam: undefined as number | undefined,
    getNextPageParam: (last) => (last.hasMore ? last.posts.at(-1)?.id : undefined),
  })
  const failure = found.error && (
    <p className={formStyles.error} role="alert">
      {fieldErrorMessages(found.error).q ?? errorMessage(found.error)}
    </p>
  )
  if (found.data === undefined) {
    return found.isError ? (
      <>
        {failure}
        <div>
          <button type="button" className="button" onClick={() => void found.refetch()}>
            もう一度試す
          </button>
        </div>
      </>
    ) : (
      <p className={pageStyles.muted}>読み込み中…</p>
    )
  }
  const { pages } = found.data
  const { total } = pages[pages.length - 1]
  return (
    <>
      <output className={pageStyles.muted}>
        {total > 0 ? `${total}件` : '見つかりません。言葉を短くするか、条件を減らしてください'}
      </output>
      {total > 0 && (
        <ul className={linkStyles.list} aria-label="検索の結果">
          {pages.flatMap((page) =>
            page.posts.map((post) => (
              <li key={post.id}>
                <PostLink
                  workspaceId={workspaceId}
                  post={post}
                  author={page.users[post.authorId]}
                  place={places.find((p) => p.id === post.conversationId)}
                  q={conditions.q}
                />
              </li>
            )),
          )}
        </ul>
      )}
      {failure}
      {found.hasNextPage && (
        <div>
          <button
            type="button"
            className="button"
            disabled={found.isFetchingNextPage}
            onClick={() => void found.fetchNextPage()}
          >
            {found.isFetchingNextPage ? '読み込み中…' : 'もっと見る'}
          </button>
        </div>
      )}
    </>
  )
}

/** S-25 検索（`/w/:workspaceId/search`、F-38・F-43）。参加していないワークスペースは S-90 */
export function SearchPage() {
  const { workspaceId } = useParams()
  return (
    <WithWorkspaces>
      {(workspaces) => {
        const workspace = findWorkspace(workspaces, workspaceId)
        return workspace ? (
          <WorkspaceLayout workspace={workspace} workspaces={workspaces}>
            <SearchScreen key={workspace.id} workspace={workspace} />
          </WorkspaceLayout>
        ) : (
          <NotFoundPage />
        )
      }}
    </WithWorkspaces>
  )
}
