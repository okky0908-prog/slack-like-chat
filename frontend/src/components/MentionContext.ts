import { createContext } from 'react'
import type { Users } from '../lib/api/client'
import type { Person } from './PersonDialog'

/** メンションの表示と、入力の候補に使うもの。PostPane が渡す */
export interface MentionContextValue {
  conversationId: number
  workspaceId: number
  /** DM の相手。チャンネルなら undefined */
  partnerId?: number
  /** 自分。読み込む前は undefined */
  meId?: number
  /** 投稿と一緒に届いた人の表示。読み込む前は undefined */
  users?: Users
  /** 紹介（D-08）を開く */
  onOpenPerson: (person: Person) => void
}

export const MentionContext = createContext<MentionContextValue | null>(null)
