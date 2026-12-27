import { describe, expect, test } from 'vitest'
import type { Post } from './api/client'
import { bumpDm } from './dms'

const dm = (conversationId: number, minute: number) => ({
  conversationId,
  partnerId: conversationId + 100,
  unreadCount: 0,
  lastPostAt: `2026-12-27T01:0${minute}:00Z`,
  lastSeq: 1,
})
const DMS = [dm(3, 3), dm(2, 2), dm(1, 1)]

function change(conversationId: number, overrides: Partial<Post> = {}) {
  const post: Post = {
    id: 1,
    conversationId,
    parentId: null,
    authorId: 1,
    seq: 5,
    changeSeq: 5,
    body: 'a',
    mentions: [],
    attachments: [],
    reactions: [],
    replyCount: 0,
    lastReplyAt: null,
    createdAt: '2026-12-27T01:09:00Z',
    editedAt: null,
    deletedAt: null,
    ...overrides,
  }
  return { conversationId, changeSeq: post.changeSeq, post, users: {} }
}

describe('DM の並び', () => {
  test('新しい投稿が届いた DM を、先頭に移す', () => {
    const bumped = bumpDm(DMS, change(1))

    expect(bumped.map((d) => d.conversationId)).toEqual([1, 3, 2])
    expect(bumped[0].lastPostAt).toBe('2026-12-27T01:09:00Z')
  })

  test.each([
    { name: '一覧にない会話', event: change(9) },
    { name: '編集・削除', event: change(1, { changeSeq: 6 }) },
    { name: '返信', event: change(1, { parentId: 7 }) },
    { name: '遅れて届いた古い投稿', event: change(1, { createdAt: '2026-12-27T01:00:30Z' }) },
  ])('$name では変えない', ({ event }) => {
    expect(bumpDm(DMS, event)).toBe(DMS)
  })
})
