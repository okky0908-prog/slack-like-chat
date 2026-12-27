/*
 * 書きかけの文（docs/features.md F-42）。場所ごとに、そのブラウザの中だけに残す。
 * ブラウザに保存できない設定（保存を止めている など）でも、失敗にはしない
 */

const PREFIX = 'chat:draft:'

/** 書いている場所。`kind` は、`c` がチャンネル、`d` が DM（URL と同じ） */
export interface DraftPlace {
  userId: number
  workspaceId: number
  kind: 'c' | 'd'
  conversationId: number
  /** スレッドなら、元の投稿の ID */
  rootId?: number
}

const keyOf = (p: DraftPlace) =>
  `${PREFIX}${p.userId}:${p.workspaceId}:${p.kind}:${p.conversationId}${p.rootId ? `:${p.rootId}` : ''}`

/** 消すかどうかを決めるのに要るところだけを読む。スレッドのものは、その会話のものとして扱う */
function placeOf(key: string): DraftPlace {
  const [userId, workspaceId, kind, conversationId] = key.slice(PREFIX.length).split(':')
  return {
    userId: Number(userId),
    workspaceId: Number(workspaceId),
    kind: kind as DraftPlace['kind'],
    conversationId: Number(conversationId),
  }
}

export function loadDraft(place: DraftPlace): string {
  try {
    return localStorage.getItem(keyOf(place)) ?? ''
  } catch {
    return ''
  }
}

/** 空なら消す */
export function saveDraft(place: DraftPlace, body: string): void {
  try {
    if (body === '') {
      localStorage.removeItem(keyOf(place))
    } else {
      localStorage.setItem(keyOf(place), body)
    }
  } catch {
    // 残せなくても、書いて送ることはできる
  }
}

function forget(isUnwanted: (place: DraftPlace) => boolean): void {
  try {
    // 消すと番号がずれるので、先に名前を集める
    const keys = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i) ?? '')
    for (const key of keys) {
      if (key.startsWith(PREFIX) && isUnwanted(placeOf(key))) {
        localStorage.removeItem(key)
      }
    }
  } catch {
    // 読めないなら、残せてもいない
  }
}

/** ログアウトした（AC-F42-3） */
export const forgetDrafts = () => forget(() => true)

/** ログインした。同じブラウザの、別の人のものを消す（AC-F42-4） */
export const keepDraftsOf = (userId: number) => forget((p) => p.userId !== userId)

/*
 * 見られなくなった場所のものを消す（AC-F42-5）。サーバーから取ったばかりの一覧だけを渡す
 * （古い一覧だと、参加したばかりのチャンネルの下書きを消してしまう）
 */

export const keepWorkspaceDrafts = (joined: number[]) =>
  forget((p) => !joined.includes(p.workspaceId))

export const forgetWorkspaceDrafts = (workspaceId: number) =>
  forget((p) => p.workspaceId === workspaceId)

/** DM は残す（投稿がまだないと一覧に出ず、ワークスペースにいる限り見られなくならないため） */
export const keepChannelDrafts = (workspaceId: number, joined: number[]) =>
  forget(
    (p) => p.workspaceId === workspaceId && p.kind === 'c' && !joined.includes(p.conversationId),
  )
