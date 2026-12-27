import { expect, test } from 'vitest'
import type { Post, Sidebar } from './api/client'
import type { PostChanged } from './realtime/posts'
import {
  applyActivity,
  applyRead,
  clearUnread,
  countPost,
  isEditedMention,
  isUnreadPost,
  tabCount,
  unreadLabel,
} from './unread'

const ME = 1
const sidebar: Sidebar = {
  channels: [
    {
      conversationId: 70,
      name: 'general',
      isPrivate: false,
      isGeneral: true,
      isMuted: false,
      hasUnread: false,
      mentionCount: 1,
      lastSeq: 10,
    },
  ],
  dms: [
    { conversationId: 80, partnerId: 2, unreadCount: 2, lastPostAt: '', lastSeq: 10 },
    { conversationId: 81, partnerId: 3, unreadCount: 0, lastPostAt: '', lastSeq: 10 },
  ],
  activityUnreadCount: 3,
  users: {},
}

function change(conversationId: number, changeSeq: number, post: Partial<Post> = {}): PostChanged {
  return {
    workspaceId: 7,
    conversationId,
    changeSeq,
    users: {},
    post: {
      id: 1,
      conversationId,
      parentId: null,
      authorId: 2,
      seq: changeSeq,
      changeSeq,
      body: 'x',
      mentions: [],
      attachments: [],
      reactions: [],
      replyCount: 0,
      lastReplyAt: null,
      createdAt: '',
      editedAt: null,
      deletedAt: null,
      ...post,
    },
  }
}

const state = (conversationId: number, lastSeq: number, unreadCount: number) => ({
  workspaceId: 7,
  conversationId,
  readSeq: 0,
  lastSeq,
  unreadCount,
  rewound: false,
})

test.each([
  [0, '0'],
  [99, '99'],
  [100, '99+'],
])('AC-F50-4 未読 %i 件は「%s」と出す', (count, label) => {
  expect(unreadLabel(count)).toBe(label)
})

test('AC-F50-1 他人の新しい投稿で_チャンネルは印が付き_DMは数が増える', () => {
  const channel = countPost(sidebar, change(70, 11), ME)
  expect(channel.sidebar.channels[0]).toMatchObject({ hasUnread: true, lastSeq: 11 })
  expect(channel.stale).toBe(false)

  const dm = countPost(sidebar, change(80, 11), ME)
  expect(dm.sidebar.dms.map((d) => d.unreadCount)).toEqual([3, 0])
  // 数は100で止める（サーバーと同じ）
  const full = { ...sidebar, dms: [{ ...sidebar.dms[0], unreadCount: 100 }] }
  expect(countPost(full, change(80, 11), ME).sidebar.dms[0].unreadCount).toBe(100)
})

test.each([
  ['自分の投稿', { authorId: ME }],
  ['返信', { parentId: 5 }],
  ['編集', { seq: 3 }],
])('AC-F50-2 %s では増えず_番号だけが進む', (_, post) => {
  const { sidebar: next, stale } = countPost(sidebar, change(80, 11, post), ME)
  expect(next.dms[0]).toMatchObject({ unreadCount: 2, lastSeq: 11 })
  expect(stale).toBe(false)
})

test('AC-F50-2 他人の投稿が消えたら_数え直す_未読がなければ数え直さない', () => {
  const gone = { seq: 3, deletedAt: '2026-12-27T00:00:00Z' }
  expect(countPost(sidebar, change(80, 11, gone), ME).stale).toBe(true)
  expect(countPost(sidebar, change(81, 11, gone), ME).stale).toBe(false)
  expect(countPost(sidebar, change(80, 11, { ...gone, authorId: ME }), ME).stale).toBe(false)
  expect(countPost(sidebar, change(80, 11, { ...gone, parentId: 5 }), ME).stale).toBe(false)
})

test('もう数えた投稿は二重に数えず_番号が飛んだら数え直す_一覧にない会話は変えない', () => {
  expect(countPost(sidebar, change(80, 10), ME)).toEqual({ sidebar, stale: false })
  expect(countPost(sidebar, change(80, 12), ME).stale).toBe(true)
  expect(countPost(sidebar, change(99, 5), ME)).toEqual({ sidebar, stale: false })
})

test('AC-F52-1 読んだ知らせで数が変わる_数えたあとに投稿が届いていたら数え直す', () => {
  const read = applyRead(sidebar, state(80, 12, 1))
  expect(read.sidebar.dms[0]).toMatchObject({ unreadCount: 1, lastSeq: 12 })
  expect(read.stale).toBe(false)
  expect(applyRead(sidebar, state(70, 10, 4)).sidebar.channels[0].hasUnread).toBe(true)

  expect(applyRead(sidebar, state(80, 9, 0))).toEqual({ sidebar, stale: true })
  expect(applyRead(sidebar, state(99, 9, 0))).toEqual({ sidebar, stale: false })
})

test('最後まで読んだら_サーバーの応答を待たずに消す', () => {
  expect(clearUnread(sidebar, 80).dms[0].unreadCount).toBe(0)
  const unread = countPost(sidebar, change(70, 11), ME).sidebar
  expect(clearUnread(unread, 70).channels[0].hasUnread).toBe(false)
  // 変わらなければ、同じものを返す（描き直さない）
  expect(clearUnread(sidebar, 70)).toBe(sidebar)
})

test('AC-F51-1 AC-F53-1 タブの数は_DMの未読と_メンションと返信の数の合計', () => {
  expect(tabCount(sidebar)).toBe(5)
  expect(tabCount(undefined)).toBe(0)
})

test('AC-F13-2 印を付けるのは_他人の新しい本体の投稿だけ', () => {
  expect(isUnreadPost(change(80, 11).post, ME)).toBe(true)
  expect(isUnreadPost(change(80, 11, { authorId: ME }).post, ME)).toBe(false)
  expect(isUnreadPost(change(80, 11, { seq: 3 }).post, ME)).toBe(false)
})

test('AC-F51-1 AC-F51-2 届いた数を_そのチャンネルと「メンションと返信」に入れる', () => {
  const next = applyActivity(sidebar, {
    workspaceId: 7,
    conversationId: 70,
    mentionCount: 2,
    activityUnreadCount: 4,
  })
  expect(next.channels[0].mentionCount).toBe(2)
  expect(next.activityUnreadCount).toBe(4)
  // DM のスレッドの分は、「メンションと返信」にだけ数える
  const dm = applyActivity(sidebar, {
    workspaceId: 7,
    conversationId: 80,
    mentionCount: 0,
    activityUnreadCount: 4,
  })
  expect(dm.channels[0].mentionCount).toBe(1)
  expect(dm.dms).toEqual(sidebar.dms)
})

test('AC-F37-4 編集で足されたかもしれないメンションは_他人の編集された投稿の_自分へのものだけ', () => {
  const edited = { editedAt: '2026-12-27T00:00:00Z', mentions: [{ userId: ME, username: 'a' }] }
  const post = (over: Partial<Post>) => change(70, 11, { ...edited, ...over }).post
  expect(isEditedMention(post({}), ME)).toBe(true)
  expect(isEditedMention(post({ editedAt: null }), ME)).toBe(false)
  expect(isEditedMention(post({ authorId: ME }), ME)).toBe(false)
  expect(isEditedMention(post({ mentions: [{ userId: 9, username: 'b' }] }), ME)).toBe(false)
})
