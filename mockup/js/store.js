// データの読み書きと、タブどうしの知らせ。
// データは localStorage に置き、ログインしている人はタブごと（sessionStorage）に持つ。
// ほかのタブが書き換えると storage の知らせが届くので、描き直す（本実装の WebSocket の代わり）。
'use strict';

const Store = (() => {
  const DATA_KEY = 'chat-mock-data-v1';
  const EVENT_KEY = 'chat-mock-event-v1';
  const PRESENCE_KEY = 'chat-mock-presence-v1';
  const ME_KEY = 'chat-mock-me';
  // 裏のタブはブラウザがタイマーを間引く（5分を過ぎると1分に1回）ので、期限は本実装の30秒より長くする
  const ONLINE_MS = 90 * 1000;

  let data = read();
  const listeners = new Set();
  const eventListeners = new Set();

  function read() {
    try {
      const raw = localStorage.getItem(DATA_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed.version === DATA_VERSION) return parsed;
      }
    } catch {
      // 壊れていたら初期データに戻す
    }
    const initial = createInitialData();
    localStorage.setItem(DATA_KEY, JSON.stringify(initial));
    return initial;
  }

  function notify() {
    listeners.forEach((fn) => fn());
  }

  window.addEventListener('storage', (e) => {
    if (e.key === DATA_KEY || e.key === null) {
      data = read();
      notify();
    } else if (e.key === EVENT_KEY && e.newValue) {
      const event = JSON.parse(e.newValue);
      eventListeners.forEach((fn) => fn(event));
    } else if (e.key === PRESENCE_KEY) {
      notify();
    }
  });

  // ---- 書き換え ----

  /** データを書き換えて保存し、このタブとほかのタブに知らせる。event はほかのタブへの出来事（帯の表示など） */
  function update(mutate, event) {
    // 写しを書き換え、保存できてから差し替える（容量を超えて保存できないときに、半端に変わらないように）
    const next = structuredClone(data);
    mutate(next);
    localStorage.setItem(DATA_KEY, JSON.stringify(next));
    data = next;
    if (event) {
      localStorage.setItem(EVENT_KEY, JSON.stringify({ ...event, at: Date.now(), from: meId() }));
    }
    notify();
  }

  function reset() {
    data = createInitialData();
    localStorage.setItem(DATA_KEY, JSON.stringify(data));
    localStorage.setItem(EVENT_KEY, JSON.stringify({ type: 'reset', at: Date.now() }));
    notify();
  }

  /** update の中で、書き換え中の写し d から次の ID を取る */
  function nextId(d, kind) {
    const id = d.nextIds[kind];
    d.nextIds[kind] += 1;
    return id;
  }

  // ---- ログイン（タブごと） ----

  function meId() {
    const v = sessionStorage.getItem(ME_KEY);
    return v ? Number(v) : null;
  }
  function me() {
    const id = meId();
    return id ? user(id) : null;
  }
  function login(username, password) {
    const u = data.users.find((x) => x.username === username.toLowerCase() && !x.deletedAt);
    if (!u || password !== DEMO_PASSWORD) return false;
    sessionStorage.setItem(ME_KEY, String(u.id));
    heartbeat();
    notify();
    return true;
  }
  function logout() {
    // ログアウトしたら、自分のオンラインの時刻を消す（相手の画面ですぐ ○ になる）。タブを閉じたときは期限切れを待つ
    const id = meId();
    if (id) {
      const presence = readPresence();
      delete presence[id];
      localStorage.setItem(PRESENCE_KEY, JSON.stringify(presence));
    }
    sessionStorage.removeItem(ME_KEY);
    notify();
  }

  // ---- オンライン状態（タブが10秒ごとに書く。90秒書かれなければオフライン） ----

  function readPresence() {
    try {
      return JSON.parse(localStorage.getItem(PRESENCE_KEY) || '{}');
    } catch {
      return {};
    }
  }
  function heartbeat() {
    const id = meId();
    if (!id) return;
    const presence = readPresence();
    presence[id] = Date.now();
    localStorage.setItem(PRESENCE_KEY, JSON.stringify(presence));
  }
  function isOnline(userId) {
    const t = readPresence()[userId];
    return Boolean(t && Date.now() - t < ONLINE_MS);
  }
  setInterval(heartbeat, 10 * 1000);
  document.addEventListener('visibilitychange', heartbeat);

  // ---- 読むもの ----

  const user = (id) => data.users.find((u) => u.id === id);
  const displayName = (u) => (u.deletedAt ? '退会したユーザー' : u.displayName);
  const workspace = (id) => data.workspaces.find((w) => w.id === id);
  const conversation = (id) => data.conversations.find((c) => c.id === id);
  const channel = (conversationId) => data.channels.find((c) => c.conversationId === conversationId);
  const dm = (conversationId) => data.dms.find((d) => d.conversationId === conversationId);
  const membership = (conversationId, userId) =>
    data.conversationMembers.find((m) => m.conversationId === conversationId && m.userId === userId);
  const isWorkspaceMember = (workspaceId, userId) =>
    data.workspaceMembers.some((m) => m.workspaceId === workspaceId && m.userId === userId);

  function workspacesOf(userId) {
    return data.workspaces
      .filter((w) => isWorkspaceMember(w.id, userId))
      .sort((a, b) => a.name.localeCompare(b.name, 'ja'));
  }

  /** 見られる会話（docs/database.md 4章）：ワークスペースのメンバーで、会話の参加者 */
  function canSee(conversationId, userId) {
    const c = conversation(conversationId);
    return Boolean(c && isWorkspaceMember(c.workspaceId, userId) && membership(conversationId, userId));
  }

  /** DM の相手 */
  function dmPartner(conversationId, userId) {
    const d = dm(conversationId);
    return user(d.userLowId === userId ? d.userHighId : d.userLowId);
  }

  function conversationName(conversationId, userId) {
    const ch = channel(conversationId);
    if (ch) return ch.name;
    return displayName(dmPartner(conversationId, userId));
  }

  /** 本体の投稿（返信を除く）。消えた投稿は、返信があるときだけ残す */
  function rootPosts(conversationId) {
    return data.posts
      .filter((p) => p.conversationId === conversationId && !p.parentId && (!p.deletedAt || p.replyCount > 0))
      .sort((a, b) => a.seq - b.seq);
  }

  function replies(rootPostId) {
    return data.posts.filter((p) => p.parentId === rootPostId && !p.deletedAt).sort((a, b) => a.seq - b.seq);
  }

  /** 本体の未読の数（自分の投稿と消えた投稿は数えない） */
  function unreadCount(conversationId, userId) {
    const m = membership(conversationId, userId);
    if (!m) return 0;
    return data.posts.filter(
      (p) => p.conversationId === conversationId && !p.parentId && !p.deletedAt && p.authorId !== userId && p.seq > m.readSeq,
    ).length;
  }

  function unreadActivity(userId, filter) {
    return data.activityItems.filter((a) => a.userId === userId && !a.readAt && filter(a));
  }

  /** チャンネルの本体での、未読のメンションの数 */
  function channelMentionCount(conversationId, userId) {
    return unreadActivity(userId, (a) => {
      if (a.conversationId !== conversationId || a.kind !== 'mention') return false;
      const p = data.posts.find((x) => x.id === a.postId);
      return p && !p.parentId;
    }).length;
  }

  /** 「メンションと返信」の数（チャンネルの本体とすべてのスレッドのメンション、スレッドの返信） */
  function activityCount(workspaceId, userId) {
    return unreadActivity(userId, (a) => a.workspaceId === workspaceId).length;
  }

  function sidebar(workspaceId, userId) {
    const joined = data.conversations.filter((c) => c.workspaceId === workspaceId && canSee(c.id, userId));
    const chans = joined
      .filter((c) => c.kind === 'channel')
      .map((c) => {
        const ch = channel(c.id);
        return {
          id: c.id,
          name: ch.name,
          isPrivate: ch.isPrivate,
          isGeneral: ch.isGeneral,
          isMuted: membership(c.id, userId).isMuted,
          hasUnread: unreadCount(c.id, userId) > 0,
          mentions: channelMentionCount(c.id, userId),
        };
      })
      .sort((a, b) => (a.isGeneral ? -1 : b.isGeneral ? 1 : a.name.localeCompare(b.name, 'ja')));
    const directs = joined
      .filter((c) => c.kind === 'dm' && c.lastPostAt)
      .sort((a, b) => b.lastPostAt.localeCompare(a.lastPostAt))
      .map((c) => {
        const partner = dmPartner(c.id, userId);
        return {
          id: c.id,
          partner,
          name: displayName(partner),
          isMuted: membership(c.id, userId).isMuted,
          unread: unreadCount(c.id, userId),
        };
      });
    return { channels: chans, dms: directs, activity: activityCount(workspaceId, userId) };
  }

  /** ワークスペースに、未読があるか（切替の一覧の印） */
  function workspaceHasUnread(workspaceId, userId) {
    const s = sidebar(workspaceId, userId);
    return s.activity > 0 || s.dms.some((d) => d.unread > 0) || s.channels.some((c) => c.hasUnread && !c.isMuted);
  }

  // ---- 投稿の操作（本実装ではサーバーが行う。決まりは docs/database.md・features.md） ----

  function bump(d, conversationId) {
    const c = d.conversations.find((x) => x.id === conversationId);
    c.lastSeq += 1;
    return c;
  }

  /** メンションの相手：その会話の参加者だけ。自分は知らせない */
  function mentionTargets(d, conversationId, body, authorId) {
    const memberIds = d.conversationMembers.filter((m) => m.conversationId === conversationId).map((m) => m.userId);
    return Markdown.mentionedUsernames(body)
      .map((name) => d.users.find((u) => u.username === name && !u.deletedAt))
      .filter((u) => u && memberIds.includes(u.id))
      .map((u) => u.id)
      .filter((id) => id !== authorId);
  }

  function addActivity(d, { userId, post, kind }) {
    const conv = d.conversations.find((c) => c.id === post.conversationId);
    const existing = d.activityItems.find((a) => a.userId === userId && a.postId === post.id);
    if (existing) {
      // 返信とメンションの両方に当たるときは1件にまとめ、メンションとして出す。どちらにも当たることを覚えておく
      if (existing.kind !== kind) existing.alsoReply = true;
      if (kind === 'mention') existing.kind = 'mention';
      existing.readAt = null;
      return;
    }
    d.activityItems.push({ userId, postId: post.id, workspaceId: conv.workspaceId, conversationId: conv.id, kind, readAt: null });
  }

  /** メンションを付け直す。前からいる人には知らせ直さず、足した人だけに知らせ、外した人の通知は消す（AC-F37-4） */
  function applyMentions(d, post) {
    const conv = d.conversations.find((c) => c.id === post.conversationId);
    const before = d.postMentions.filter((m) => m.postId === post.id).map((m) => m.userId);
    const targets = mentionTargets(d, post.conversationId, post.body, post.authorId);
    d.postMentions = d.postMentions.filter((m) => m.postId !== post.id);
    targets.forEach((userId) => d.postMentions.push({ postId: post.id, userId }));
    // DM の本体のメンションは、DM の未読としてだけ数える（一覧に出さない）
    if (conv.kind === 'dm' && !post.parentId) return;
    targets.filter((id) => !before.includes(id)).forEach((userId) => addActivity(d, { userId, post, kind: 'mention' }));
    before.filter((id) => !targets.includes(id)).forEach((userId) => {
      const item = d.activityItems.find((a) => a.userId === userId && a.postId === post.id && a.kind === 'mention');
      if (!item) return;
      if (item.alsoReply) {
        item.kind = 'reply'; // 返信の通知としては残す
        item.alsoReply = false;
      } else {
        d.activityItems = d.activityItems.filter((a) => a !== item);
      }
    });
  }

  function addPost({ conversationId, body, parentId = null, attachments = [], authorId = meId(), clientPostId }) {
    let created;
    update((d) => {
      if (clientPostId && d.posts.some((p) => p.authorId === authorId && p.clientPostId === clientPostId)) return; // 送り直しても1件
      const conv = bump(d, conversationId);
      const now = new Date().toISOString();
      created = {
        id: d.nextIds.post++, conversationId, parentId, authorId, clientPostId, body, seq: conv.lastSeq, changeSeq: conv.lastSeq,
        replyCount: 0, lastReplyAt: null, createdAt: now, editedAt: null, deletedAt: null,
        attachments: attachments.map((a) => ({ ...a, id: nextId(d, 'attachment') })),
      };
      d.posts.push(created);
      if (parentId) {
        const root = d.posts.find((p) => p.id === parentId);
        root.replyCount += 1;
        root.lastReplyAt = now;
        root.changeSeq = conv.lastSeq;
        // 返信の通知：スレッドを始めた人と、返信したことのある人
        let mine = d.threadMembers.find((t) => t.rootPostId === parentId && t.userId === authorId);
        if (!mine) d.threadMembers.push((mine = { rootPostId: parentId, userId: authorId, followFromSeq: null, readSeq: created.seq }));
        if (mine.followFromSeq === null) mine.followFromSeq = created.seq;
        mine.readSeq = created.seq;
        if (!d.threadMembers.some((t) => t.rootPostId === parentId && t.userId === root.authorId)) {
          d.threadMembers.push({ rootPostId: parentId, userId: root.authorId, followFromSeq: root.seq, readSeq: root.seq });
        }
        d.threadMembers
          .filter((t) => t.rootPostId === parentId && t.userId !== authorId && t.followFromSeq !== null && d.conversationMembers.some((m) => m.conversationId === conversationId && m.userId === t.userId))
          .forEach((t) => addActivity(d, { userId: t.userId, post: created, kind: 'reply' }));
      } else {
        conv.lastPostAt = now;
        const mine = d.conversationMembers.find((m) => m.conversationId === conversationId && m.userId === authorId);
        mine.readSeq = Math.max(mine.readSeq, created.seq);
        mine.maxReadSeq = Math.max(mine.maxReadSeq, created.seq);
      }
      applyMentions(d, created);
      d.mock.typing = d.mock.typing.filter((t) => t.userId !== authorId);
    }, { type: 'post', conversationId });
    return created;
  }

  function editPost(postId, body) {
    update((d) => {
      const post = d.posts.find((p) => p.id === postId);
      if (!post || post.deletedAt || post.authorId !== meId()) return;
      const conv = bump(d, post.conversationId);
      post.body = body;
      post.editedAt = new Date().toISOString();
      post.changeSeq = conv.lastSeq;
      // 編集で足されたメンションも、すでに読んだ投稿でも知らせる（AC-F37-4）
      applyMentions(d, post);
    });
  }

  function deletePost(postId) {
    update((d) => {
      const post = d.posts.find((p) => p.id === postId);
      if (!post || post.deletedAt) return;
      const conv = bump(d, post.conversationId);
      post.body = null;
      post.deletedAt = new Date().toISOString();
      post.changeSeq = conv.lastSeq;
      post.attachments = [];
      d.reactions = d.reactions.filter((r) => r.postId !== postId);
      d.postMentions = d.postMentions.filter((m) => m.postId !== postId);
      d.activityItems = d.activityItems.filter((a) => a.postId !== postId);
      if (post.parentId) {
        const root = d.posts.find((p) => p.id === post.parentId);
        root.replyCount -= 1;
        const rest = d.posts.filter((p) => p.parentId === root.id && !p.deletedAt);
        root.lastReplyAt = rest.length ? rest[rest.length - 1].createdAt : null;
        root.changeSeq = conv.lastSeq;
      }
    });
  }

  function toggleReaction(postId, emoji) {
    update((d) => {
      const post = d.posts.find((p) => p.id === postId);
      if (!post || post.deletedAt || !REACTIONS.includes(emoji)) return;
      const me = meId();
      const idx = d.reactions.findIndex((r) => r.postId === postId && r.emoji === emoji && r.userId === me);
      if (idx >= 0) d.reactions.splice(idx, 1);
      else d.reactions.push({ postId, emoji, userId: me });
      post.changeSeq = bump(d, post.conversationId).lastSeq;
    });
  }

  /** 本体をここまで読んだ。前には戻らない。メンションの通知も読んだことにする */
  function markRead(conversationId, seq) {
    const me = meId();
    const m = membership(conversationId, me);
    const unreadMentions = data.activityItems.some((a) => a.userId === me && !a.readAt && a.conversationId === conversationId && (() => {
      const p = data.posts.find((x) => x.id === a.postId);
      return p && !p.parentId && p.seq <= seq;
    })());
    if (!m || (m.readSeq >= seq && !unreadMentions)) return;
    update((d) => {
      const mm = d.conversationMembers.find((x) => x.conversationId === conversationId && x.userId === me);
      mm.readSeq = Math.max(mm.readSeq, seq);
      mm.maxReadSeq = Math.max(mm.maxReadSeq, seq);
      const now = new Date().toISOString();
      d.activityItems.forEach((a) => {
        const p = d.posts.find((x) => x.id === a.postId);
        if (a.userId === me && !a.readAt && a.conversationId === conversationId && p && !p.parentId && p.seq <= seq) a.readAt = now;
      });
    });
  }

  /** ここから未読にする（F-52）。「既読 N」の位置（maxReadSeq）は戻さない */
  function markUnreadFrom(conversationId, seq) {
    update((d) => {
      const m = d.conversationMembers.find((x) => x.conversationId === conversationId && x.userId === meId());
      m.readSeq = seq - 1;
    });
  }

  /** スレッドを読んだ。返信とメンションの通知も読んだことにする */
  function markThreadRead(rootPostId) {
    const me = meId();
    const list = replies(rootPostId);
    const last = list.length ? list[list.length - 1].seq : data.posts.find((p) => p.id === rootPostId).seq;
    const t = data.threadMembers.find((x) => x.rootPostId === rootPostId && x.userId === me);
    const ids = new Set(list.map((p) => p.id));
    const unread = data.activityItems.some((a) => a.userId === me && !a.readAt && ids.has(a.postId));
    if (t && t.readSeq >= last && !unread) return;
    update((d) => {
      let tm = d.threadMembers.find((x) => x.rootPostId === rootPostId && x.userId === me);
      if (!tm) d.threadMembers.push((tm = { rootPostId, userId: me, followFromSeq: null, readSeq: 0 }));
      tm.readSeq = Math.max(tm.readSeq, last);
      const now = new Date().toISOString();
      d.activityItems.forEach((a) => {
        if (a.userId === me && !a.readAt && ids.has(a.postId)) a.readAt = now;
      });
    });
  }

  /** 入力中（F-61）。3秒に1回まで送り、5秒で消える */
  function setTyping(conversationId, rootPostId, userId = meId()) {
    const now = Date.now();
    const mine = data.mock.typing.find((t) => t.userId === userId && t.conversationId === conversationId && t.rootPostId === rootPostId);
    if (mine && now - mine.at < 3000) return;
    update((d) => {
      d.mock.typing = d.mock.typing.filter((t) => now - t.at < 5000 && !(t.userId === userId && t.conversationId === conversationId && t.rootPostId === rootPostId));
      d.mock.typing.push({ userId, conversationId, rootPostId, at: now });
    });
  }

  function typingUsers(conversationId, rootPostId, userId) {
    const now = Date.now();
    return data.mock.typing
      .filter((t) => t.conversationId === conversationId && t.rootPostId === rootPostId && t.userId !== userId && now - t.at < 5000)
      .map((t) => user(t.userId));
  }

  /** 「既読 N」（F-62）：投稿より前から参加していて今も参加している人のうち、その投稿まで読んだ人。自分は数えない */
  function readers(post) {
    if (post.parentId) {
      return data.threadMembers
        .filter((t) => t.rootPostId === post.parentId && t.userId !== post.authorId && t.readSeq >= post.seq && canSee(post.conversationId, t.userId))
        .map((t) => user(t.userId));
    }
    return data.conversationMembers
      .filter((m) => m.conversationId === post.conversationId && m.userId !== post.authorId && m.joinedSeq < post.seq && m.maxReadSeq >= post.seq && isWorkspaceMember(conversation(post.conversationId).workspaceId, m.userId))
      .map((m) => user(m.userId));
  }

  function reactionsOf(postId) {
    const groups = new Map();
    data.reactions.filter((r) => r.postId === postId).forEach((r) => {
      if (!groups.has(r.emoji)) groups.set(r.emoji, []);
      groups.get(r.emoji).push(user(r.userId));
    });
    return REACTIONS.filter((e) => groups.has(e)).map((e) => ({ emoji: e, users: groups.get(e) }));
  }

  function conversationMembersOf(conversationId) {
    return data.conversationMembers.filter((m) => m.conversationId === conversationId).map((m) => user(m.userId)).filter((u) => !u.deletedAt);
  }

  return {
    get data() {
      return data;
    },
    update,
    reset,
    nextId,
    subscribe: (fn) => listeners.add(fn),
    onEvent: (fn) => eventListeners.add(fn),
    meId,
    me,
    login,
    logout,
    isOnline,
    user,
    displayName,
    workspace,
    conversation,
    channel,
    dm,
    membership,
    isWorkspaceMember,
    workspacesOf,
    canSee,
    dmPartner,
    conversationName,
    rootPosts,
    replies,
    unreadCount,
    activityCount,
    sidebar,
    workspaceHasUnread,
    addPost,
    editPost,
    deletePost,
    toggleReaction,
    markRead,
    markUnreadFrom,
    markThreadRead,
    setTyping,
    typingUsers,
    readers,
    reactionsOf,
    conversationMembersOf,
  };
})();
