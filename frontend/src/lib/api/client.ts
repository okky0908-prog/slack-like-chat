/*
 * サーバーの API の呼び出し（docs/api.md 1章）
 * - ログインの状態は Cookie（HttpOnly）で、ブラウザが自動で送る。画面は持たない
 * - 変更する操作（GET のほか）では、Cookie `XSRF-TOKEN` の値をヘッダー `X-XSRF-TOKEN` に入れる（CSRF 対策）。
 *   まだ Cookie がなければ、先に `GET /api/health` を開いて受け取る
 * - 失敗は ApiError にする。画面は status ではなく code で見分ける（文言は lib/messages.ts）
 */

/** 項目ごとの入力の違反（docs/api.md 1.1 の errors） */
export interface FieldError {
  field: string
  code: string
}

/** 自分の情報（docs/api.md 2.1） */
export interface Me {
  id: number
  username: string
  displayName: string
  statusText: string
  /** アバターの URL（`/api/users/{u}/avatar?v=<版>`）。なければ null */
  avatarUrl: string | null
}

/** プロフィールの変更（docs/api.md 2.1）。送った項目だけを変える */
export interface ProfileChange {
  displayName?: string
  statusText?: string
}

export interface PasswordChange {
  currentPassword: string
  newPassword: string
}

/** 参加しているワークスペース（docs/api.md 2.2） */
export interface Workspace {
  id: number
  name: string
  role: 'owner' | 'member'
  /** `#general` の会話の ID。開いたことのないワークスペースでは、ここを開く */
  generalChannelId: number
  /** 参加しているチャンネルか DM に、未読があるか（AC-F13-2） */
  hasUnread: boolean
}

/** 招待リンクを開いた人に見せるもの（docs/api.md 2.2） */
export interface InvitePreview {
  workspaceId: number
  name: string
  memberCount: number
  /** 参加済みか。ログインしていなければ null */
  joined: boolean | null
}

/** オーナーが見る招待リンク（docs/api.md 2.2）。URL は `/invite/<token>` */
export interface WorkspaceInvite {
  token: string
  /** 期限の時刻（ISO 8601）。この時刻からは使えない */
  expiresAt: string
}

/** ワークスペースのメンバーの1人（docs/api.md 2.2）。一覧は、オーナーが先頭で、あとは表示名の順 */
export interface Member {
  id: number
  username: string
  displayName: string
  statusText: string
  avatarUrl: string | null
  role: 'owner' | 'member'
}

/**
 * 退会の前の確認（docs/api.md 2.1）。オーナーのワークスペースがあれば、退会できない。
 * 自分だけが参加しているプライベートチャンネルは、退会で消える（退会は止めない）
 */
export interface WithdrawalCheck {
  ownedWorkspaces: { id: number; name: string }[]
  vanishingChannels: {
    conversationId: number
    name: string
    workspaceId: number
    workspaceName: string
  }[]
}

export interface Credentials {
  username: string
  password: string
}

/**
 * API がエラーを返した・通信に失敗したときに投げる。code は API の code に、画面だけで使うものを足す
 * - NETWORK_ERROR：通信そのものに失敗した（オフライン・サーバーが止まっている など）。status は 0
 * - UNKNOWN：API の形でないエラーが返った（途中の振り分け役のエラーページ など）
 */
export class ApiError extends Error {
  readonly status: number
  readonly code: string
  readonly fieldErrors: FieldError[]
  /** 応答の Retry-After（秒）。ログインを止めているときに、あとどのくらいで試せるか */
  readonly retryAfterSeconds: number | null

  constructor(
    status: number,
    code: string,
    fieldErrors: FieldError[] = [],
    retryAfterSeconds: number | null = null,
  ) {
    super(code)
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.fieldErrors = fieldErrors
    this.retryAfterSeconds = retryAfterSeconds
  }
}

// 使っている途中でログインが切れたとき（401 UNAUTHENTICATED）の処理。lib/auth.ts が、ログアウトの状態にする処理を登録する
let unauthorizedHandler: (() => void) | null = null

export function setUnauthorizedHandler(handler: (() => void) | null): void {
  unauthorizedHandler = handler
}

function csrfToken(): string | null {
  for (const cookie of document.cookie.split(';')) {
    const [name, ...value] = cookie.trim().split('=')
    if (name === 'XSRF-TOKEN') {
      return decodeURIComponent(value.join('='))
    }
  }
  return null
}

/** CSRF の値。WebSocket の CONNECT でも同じ値を使う（docs/api.md 4.1） */
export async function ensureCsrfToken(): Promise<string> {
  if (csrfToken() === null) {
    await send('/api/health', { method: 'GET' })
  }
  return csrfToken() ?? ''
}

async function send(path: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(path, { credentials: 'same-origin', ...init })
  } catch {
    throw new ApiError(0, 'NETWORK_ERROR')
  }
}

async function toError(response: Response): Promise<ApiError> {
  let body: unknown = null
  try {
    body = await response.json()
  } catch {
    // JSON でない応答（振り分け役のエラーページ など）
  }
  const problem = (body ?? {}) as { code?: unknown; errors?: unknown }
  const code = typeof problem.code === 'string' ? problem.code : 'UNKNOWN'
  const errors = Array.isArray(problem.errors) ? (problem.errors as FieldError[]) : []
  // Retry-After は正の秒数のときだけ使う（日時の形・空・0 なら、残りの時間は出さない。Number('') は 0 になる）
  const retryAfter = Number(response.headers.get('Retry-After') ?? Number.NaN)
  return new ApiError(
    response.status,
    code,
    errors,
    Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : null,
  )
}

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  /** JSON にして送る値 */
  body?: unknown
  /** フォームの形（multipart/form-data）で送る値。ファイルを送るときに使う */
  form?: FormData
}

/** API の失敗で、code がどれかに当たるか */
export function hasErrorCode(error: unknown, ...codes: string[]): boolean {
  return error instanceof ApiError && codes.includes(error.code)
}

/** API を呼ぶ。成功なら本文（204 なら undefined）、失敗なら ApiError を投げる */
export async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const method = options.method ?? 'GET'
  const headers: Record<string, string> = {}
  if (method !== 'GET') {
    headers['X-XSRF-TOKEN'] = await ensureCsrfToken()
  }
  // フォームの形のときは、区切りの文字列つきの Content-Type をブラウザが付けるので、自分では決めない
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json'
  }
  const response = await send(path, {
    method,
    headers,
    body: options.form ?? (options.body === undefined ? undefined : JSON.stringify(options.body)),
  })
  if (!response.ok) {
    const error = await toError(response)
    if (error.code === 'UNAUTHENTICATED') {
      unauthorizedHandler?.()
    }
    throw error
  }
  if (response.status === 204) {
    return undefined as T
  }
  return (await response.json()) as T
}

export function getMe(): Promise<Me> {
  return request<Me>('/api/me')
}

export function signup(input: Credentials): Promise<Me> {
  return request<Me>('/api/auth/signup', { method: 'POST', body: input })
}

export function login(input: Credentials): Promise<Me> {
  return request<Me>('/api/auth/login', { method: 'POST', body: input })
}

export function logout(): Promise<void> {
  return request<void>('/api/auth/logout', { method: 'POST' })
}

export function updateProfile(change: ProfileChange): Promise<Me> {
  return request<Me>('/api/me', { method: 'PATCH', body: change })
}

/** アバターを送る。項目の名前は file（docs/api.md 2.1） */
export function uploadAvatar(file: File): Promise<Me> {
  const form = new FormData()
  form.append('file', file)
  return request<Me>('/api/me/avatar', { method: 'PUT', form })
}

export function removeAvatar(): Promise<Me> {
  return request<Me>('/api/me/avatar', { method: 'DELETE' })
}

/** パスワードを変える。このブラウザは使い続けられ、ほかのブラウザはログアウトする（docs/api.md 2.1） */
export function changePassword(change: PasswordChange): Promise<void> {
  return request<void>('/api/me/password', { method: 'PUT', body: change })
}

/** 退会する。このブラウザのログインも消える */
export function withdraw(password: string): Promise<void> {
  return request<void>('/api/me/withdrawal', { method: 'POST', body: { password } })
}

/** 参加しているワークスペース。参加した順 */
export function listWorkspaces(): Promise<Workspace[]> {
  return request<Workspace[]>('/api/workspaces')
}

/** ワークスペースを作る。作った人がオーナーになり、`#general` に入る */
export function createWorkspace(name: string): Promise<Workspace> {
  return request<Workspace>('/api/workspaces', { method: 'POST', body: { name } })
}

/** 退会の前の確認 */
export function getWithdrawalCheck(): Promise<WithdrawalCheck> {
  return request<WithdrawalCheck>('/api/me/withdrawal')
}

/** 招待リンクを開く。ログインしていなくても使える。使えないリンクは 404 NOT_FOUND */
export function getInvite(token: string): Promise<InvitePreview> {
  return request<InvitePreview>(`/api/invites/${encodeURIComponent(token)}`)
}

/** 招待リンクで参加する。参加済みなら、何もせずに同じものを返す */
export function acceptInvite(token: string): Promise<Workspace> {
  return request<Workspace>(`/api/invites/${encodeURIComponent(token)}/acceptance`, {
    method: 'POST',
  })
}

/** 今使える招待リンク（オーナーだけ）。発行していない・期限が切れた・無効にしたときは null */
export async function getWorkspaceInvite(workspaceId: number): Promise<WorkspaceInvite | null> {
  return (
    (await request<WorkspaceInvite | undefined>(`/api/workspaces/${workspaceId}/invite`)) ?? null
  )
}

/** 招待リンクを発行し直す（オーナーだけ）。前のリンクは使えなくなる */
export function reissueInvite(workspaceId: number): Promise<WorkspaceInvite> {
  return request<WorkspaceInvite>(`/api/workspaces/${workspaceId}/invite`, { method: 'POST' })
}

/** 招待リンクを無効にする（オーナーだけ） */
export function revokeInvite(workspaceId: number): Promise<void> {
  return request<void>(`/api/workspaces/${workspaceId}/invite`, { method: 'DELETE' })
}

/** 名前を変える（オーナーだけ） */
export function renameWorkspace(workspaceId: number, name: string): Promise<Workspace> {
  return request<Workspace>(`/api/workspaces/${workspaceId}`, { method: 'PATCH', body: { name } })
}

/** 削除する（オーナーだけ）。確認のため、今の名前を送る。合わなければ 400（項目 name の MISMATCH） */
export function deleteWorkspace(workspaceId: number, name: string): Promise<void> {
  return request<void>(`/api/workspaces/${workspaceId}/deletion`, {
    method: 'POST',
    body: { name },
  })
}

/** オーナーを譲渡する（オーナーだけ）。自分はメンバーになる */
export function transferOwnership(workspaceId: number, userId: number): Promise<void> {
  return request<void>(`/api/workspaces/${workspaceId}/owner`, {
    method: 'PUT',
    body: { userId },
  })
}

/** 退出する。オーナーは 409 OWNER_MUST_TRANSFER */
export function leaveWorkspace(workspaceId: number): Promise<void> {
  return request<void>(`/api/workspaces/${workspaceId}/members/me`, { method: 'DELETE' })
}

/** メンバーの全員 */
export function listMembers(workspaceId: number): Promise<Member[]> {
  return request<Member[]>(`/api/workspaces/${workspaceId}/members`)
}

/** メンバーをキックする（オーナーだけ）。今の招待リンクも無効になる。相手がメンバーでなければ 404 */
export function kickMember(workspaceId: number, userId: number): Promise<void> {
  return request<void>(`/api/workspaces/${workspaceId}/members/${userId}`, { method: 'DELETE' })
}

/** チャンネル一覧の1件（docs/api.md 2.3） */
export interface Channel {
  conversationId: number
  name: string
  description: string
  isPrivate: boolean
  isGeneral: boolean
  memberCount: number
  /** 見る人が参加しているか */
  joined: boolean
}

/** サイドバーの、参加しているチャンネルの1件（docs/api.md 3.2） */
export interface SidebarChannel {
  conversationId: number
  name: string
  isPrivate: boolean
  isGeneral: boolean
  isMuted: boolean
  /** 本体に未読があるか */
  hasUnread: boolean
  /** 本体での、自分への未読のメンションの数（100まで） */
  mentionCount: number
  /** 未読を数えたときの、会話の変更番号 */
  lastSeq: number
}

/** サイドバーの DM の1件（docs/api.md 3.2） */
export interface SidebarDm {
  conversationId: number
  partnerId: number
  /** 本体の未読の数（100まで） */
  unreadCount: number
  /** 本体の最後の投稿の日時。新しい順に並べる */
  lastPostAt: string
  lastSeq: number
}

/** サイドバー */
export interface Sidebar {
  channels: SidebarChannel[]
  /** 「メンションと返信」の未読の数（100まで） */
  activityUnreadCount: number
  dms: SidebarDm[]
  /** DM の相手の表示 */
  users: Users
}

/** 1つの DM（docs/api.md 2.3） */
export interface Dm {
  conversationId: number
  workspaceId: number
  partnerId: number
  /** 相手がワークスペースにいない。読めるが、送れない */
  partnerLeft: boolean
  users: Users
}

/** 相手との DM を開く。なければ作る */
export function openDm(workspaceId: number, userId: number): Promise<Dm> {
  return request<Dm>(`/api/workspaces/${workspaceId}/dms`, { method: 'POST', body: { userId } })
}

export function getDm(conversationId: number): Promise<Dm> {
  return request<Dm>(`/api/dms/${conversationId}`)
}

/** パブリックの全部と、参加しているプライベート。`#general` が先頭で、あとは名前の順 */
export function listChannels(workspaceId: number): Promise<Channel[]> {
  return request<Channel[]>(`/api/workspaces/${workspaceId}/channels`)
}

/** ワークスペースのメンバーのうち、オンラインの人 */
export function getPresence(workspaceId: number): Promise<{ userIds: number[] }> {
  return request(`/api/workspaces/${workspaceId}/presence`)
}

export function getSidebar(workspaceId: number): Promise<Sidebar> {
  return request<Sidebar>(`/api/workspaces/${workspaceId}/sidebar`)
}

/** チャンネルを作る（オーナーだけ）。同じ名前があれば 409 `CHANNEL_NAME_TAKEN` */
export function createChannel(
  workspaceId: number,
  channel: { name: string; description: string; isPrivate: boolean },
): Promise<Channel> {
  return request<Channel>(`/api/workspaces/${workspaceId}/channels`, {
    method: 'POST',
    body: channel,
  })
}

/** パブリックに参加する。参加済みなら何もしない */
export function joinChannel(conversationId: number): Promise<void> {
  return request<void>(`/api/channels/${conversationId}/join`, { method: 'POST' })
}

/** 名前・説明を変える（オーナーだけ）。送った項目だけを変える。`#general` は説明だけ */
export function updateChannel(
  conversationId: number,
  changes: { name?: string; description?: string },
): Promise<Channel> {
  return request<Channel>(`/api/channels/${conversationId}`, { method: 'PATCH', body: changes })
}

/** 削除する（オーナーだけ。参加していないプライベートは 404） */
export function deleteChannel(conversationId: number): Promise<void> {
  return request<void>(`/api/channels/${conversationId}`, { method: 'DELETE' })
}

/** 公開・非公開を切り替える（参加しているオーナーだけ）。参加者は変わらない */
export function setChannelVisibility(conversationId: number, isPrivate: boolean): Promise<void> {
  return request<void>(`/api/channels/${conversationId}/visibility`, {
    method: 'PUT',
    body: { isPrivate },
  })
}

/** 退出する。参加者がいなくなったプライベートは消える */
export function leaveChannel(conversationId: number): Promise<void> {
  return request<void>(`/api/channels/${conversationId}/members/me`, { method: 'DELETE' })
}

/** 参加者の全員（docs/api.md 2.3）。形と並びはメンバー一覧と同じで、`role` はワークスペースでの役割 */
export function listChannelMembers(conversationId: number): Promise<Member[]> {
  return request<Member[]>(`/api/channels/${conversationId}/members`)
}

/** プライベートに招待する（F-23）。一度に INVITE_MAX 人まで */
export function inviteToChannel(conversationId: number, userIds: number[]): Promise<void> {
  return request<void>(`/api/channels/${conversationId}/members`, {
    method: 'POST',
    body: { userIds },
  })
}

/** 一度に招待できる人数（docs/features.md F-23。サーバーと同じ） */
export const INVITE_MAX = 100

/** 参加者を外す（F-27。参加しているオーナー） */
export function removeFromChannel(conversationId: number, userId: number): Promise<void> {
  return request<void>(`/api/channels/${conversationId}/members/${userId}`, { method: 'DELETE' })
}

/** 投稿（docs/api.md 3.1）。リアクション・既読の数は、それぞれを作る段階で足す */
/** 本文でメンションされた参加者（F-37）。username は、本文と照らし合わせるための小文字 */
export interface Mention {
  userId: number
  username: string
}

/** 添付（F-35）。中身は lib/attachments の attachmentUrl で読む */
export interface Attachment {
  id: number
  kind: 'image' | 'video'
  fileName: string
  byteSize: number
  /** 分からなければ、どちらも null */
  width: number | null
  height: number | null
}

/** 投稿に付いた、1種類の絵文字 */
export interface Reaction {
  /** 名前（lib/reactions.ts） */
  emoji: string
  /** 付けた人。1人以上 */
  userIds: number[]
}

export interface Post {
  id: number
  conversationId: number
  /** 返信なら、元の投稿。本体の投稿なら null */
  parentId: number | null
  authorId: number
  /** 並び順。変わらない */
  seq: number
  /** 最後に変わったときの変更番号 */
  changeSeq: number
  /** 消えた投稿は null */
  body: string | null
  mentions: Mention[]
  /** 付けた順 */
  attachments: Attachment[]
  /** 候補の順 */
  reactions: Reaction[]
  replyCount: number
  lastReplyAt: string | null
  createdAt: string
  editedAt: string | null
  deletedAt: string | null
}

/** 投稿と一緒に返る人の表示。退会した人の displayName は「退会したユーザー」 */
export interface UserSummary {
  displayName: string
  avatarUrl: string | null
  deleted: boolean
}

/** 人の ID ごとの表示 */
export type Users = Record<string, UserSummary>

/** 自分の投稿の、読んだ人の数（投稿の ID ごと。F-62）。0人の投稿は入らない */
export type ReadCounts = Record<string, number>

/** 投稿の一覧（docs/api.md 2.4）。古い順に50件まで */
export interface PostPage {
  posts: Post[]
  users: Users
  /** 会話の、最後に変わったときの番号。投稿より先に読んだ値 */
  lastSeq: number
  hasBefore: boolean
  hasAfter: boolean
  /** 読んだ位置。スレッドでは、そのスレッドの位置 */
  readSeq?: number
  /** 未読の始まりの投稿の seq。未読がなければ null。スレッドでは、知らせた返信だけを数える */
  firstUnreadSeq?: number | null
  readCounts?: ReadCounts
}

/** スレッド。posts は返信 */
export interface ThreadPage extends PostPage {
  /** 元の投稿。消えていて、返信だけが残っていることもある */
  root: Post
}

/** 取る場所（seq）。その番号より前・より後・前後のどれか1つ。渡さなければ最新 */
export interface PageRange {
  before?: number
  after?: number
  around?: number
}

function rangeQuery(range: PageRange = {}) {
  // 出している投稿がすべて消えると、続きの番号がない。何も付けずに、最新を取る
  return Object.entries(range)
    .filter(([, seq]) => seq !== undefined)
    .map(([key, seq]) => `?${key}=${seq}`)
    .join('')
}

/** 元の投稿と、返信 */
export function getReplies(rootId: number, range?: PageRange): Promise<ThreadPage> {
  return request<ThreadPage>(`/api/posts/${rootId}/replies${rangeQuery(range)}`)
}

/** 投稿・編集・削除の結果。root は、返信の数の変わった元の投稿（変わっていなければ null） */
export interface PostResult {
  post: Post
  root: Post | null
  users: Users
}

export function getPosts(conversationId: number, range?: PageRange): Promise<PostPage> {
  return request<PostPage>(`/api/conversations/${conversationId}/posts${rangeQuery(range)}`)
}

/** 本人の読んだ位置と未読（docs/api.md 2.6）。知らせ `read.changed` も同じ形 */
export interface ReadState {
  workspaceId: number
  conversationId: number
  readSeq: number
  /** 未読を数えたときの、会話の変更番号 */
  lastSeq: number
  /** 本体の未読の数（100まで） */
  unreadCount: number
  /** 「ここから未読にする」で変えたか */
  rewound: boolean
}

/** 本体をここまで表示した。前には戻らない */
export function markRead(conversationId: number, seq: number): Promise<ReadState> {
  return request(`/api/conversations/${conversationId}/read`, { method: 'PUT', body: { seq } })
}

/** この投稿から未読にする。本体の、消えていない投稿だけ */
export function markUnreadFrom(conversationId: number, postId: number): Promise<ReadState> {
  return request(`/api/conversations/${conversationId}/unread-from`, {
    method: 'PUT',
    body: { postId },
  })
}

/** 知らせ `activity.changed`。本人の今の数（docs/api.md 4.3） */
export interface ActivityCounts {
  workspaceId: number
  conversationId: number
  /** この会話の本体での、未読のメンションの数 */
  mentionCount: number
  /** ワークスペースの「メンションと返信」の未読の数 */
  activityUnreadCount: number
}

/** 「メンションと返信」の1件 */
export interface ActivityItem {
  kind: 'mention' | 'reply'
  isUnread: boolean
  post: Post
}

/** 新しい順に20件まで */
export interface ActivityPage {
  items: ActivityItem[]
  users: Users
  hasMore: boolean
}

/** olderThan は、続きを取るときの、前に返った最後の投稿の ID */
export function listActivity(workspaceId: number, olderThan?: number): Promise<ActivityPage> {
  const query = olderThan === undefined ? '' : `?olderThan=${olderThan}`
  return request(`/api/workspaces/${workspaceId}/activity${query}`)
}

/** 1件を読んだ。読んだ位置より前の投稿に、編集でメンションが足されたときに使う */
export function markActivityRead(postId: number): Promise<void> {
  return request(`/api/activity/${postId}/read`, { method: 'PUT' })
}

/** スレッドをここまで表示した。前には戻らない */
export function markThreadRead(rootId: number, seq: number): Promise<void> {
  return request(`/api/posts/${rootId}/thread-read`, { method: 'PUT', body: { seq } })
}

/** 自分だけの、チャンネルのミュートの切替 */
export function muteChannel(conversationId: number, isMuted: boolean): Promise<void> {
  return request(`/api/channels/${conversationId}/mute`, { method: 'PUT', body: { isMuted } })
}

/** 投稿の1件。場所（会話・スレッド・番号）を知るために使う。ない・消えた・見られないなら 404 */
export function getPost(postId: number): Promise<PostResult> {
  return request(`/api/posts/${postId}`)
}

/** 検索の結果。新しい順に20件まで */
export interface SearchResult {
  /** 条件に合う投稿の、全部の数 */
  total: number
  posts: Post[]
  users: Users
  hasMore: boolean
}

/** query は lib/search.ts の apiQuery で作る */
export function searchPosts(workspaceId: number, query: string): Promise<SearchResult> {
  return request(`/api/workspaces/${workspaceId}/search?${query}`)
}

/** リアクションを付ける（on）か外す。何度送っても結果は同じ。変わったあとの投稿が返る */
export function setReaction(postId: number, emoji: string, on: boolean): Promise<PostResult> {
  return request(`/api/posts/${postId}/reactions/${emoji}`, { method: on ? 'PUT' : 'DELETE' })
}

/** 取りこぼした変更。多すぎたら tooMany で、posts は空（最新を取り直す） */
export interface PostChanges {
  tooMany: boolean
  /** 変わった順。消えた投稿と返信も入る */
  posts: Post[]
  users: Users
  lastSeq: number
  readCounts?: ReadCounts
}

/** 自分の投稿を読んだ人 */
export function getReaders(postId: number): Promise<{ userIds: number[]; users: Users }> {
  return request(`/api/posts/${postId}/readers`)
}

/** since より後に変わった投稿 */
export function getChanges(conversationId: number, since: number): Promise<PostChanges> {
  return request<PostChanges>(`/api/conversations/${conversationId}/changes?since=${since}`)
}

/** 自分の投稿の本文を変える。変わったあとの投稿が返る */
export function editPost(postId: number, body: string): Promise<PostResult> {
  return request(`/api/posts/${postId}`, { method: 'PATCH', body: { body } })
}

/** 投稿を消す。消えたあとの投稿（本文なし）が返る */
export function deletePost(postId: number): Promise<PostResult> {
  return request(`/api/posts/${postId}`, { method: 'DELETE' })
}

/** 投稿する。parentId を渡すと、その投稿への返信。同じ clientPostId なら、何度送っても1件になる */
export function sendPost(
  conversationId: number,
  input: {
    clientPostId: string
    body: string
    parentId: number | null
    attachmentIds: number[]
  },
): Promise<PostResult> {
  return request(`/api/conversations/${conversationId}/posts`, { method: 'POST', body: input })
}

/** 送るファイルの申告 */
export interface NewAttachment {
  fileName: string
  contentType: string
  byteSize: number
  width: number | null
  height: number | null
}

/** ファイルを送る先の URL を発行する。送り終えたら completeAttachment を呼ぶ */
export function issueAttachment(
  conversationId: number,
  input: NewAttachment,
): Promise<{ id: number; uploadUrl: string }> {
  return request(`/api/conversations/${conversationId}/attachments`, {
    method: 'POST',
    body: input,
  })
}

/** 送ったファイルの中身を、サーバーに確かめてもらう */
export function completeAttachment(id: number): Promise<Attachment> {
  return request(`/api/attachments/${id}/completion`, { method: 'POST' })
}

/** 投稿する前の添付を取り消す */
export function cancelAttachment(id: number): Promise<void> {
  return request(`/api/attachments/${id}`, { method: 'DELETE' })
}
