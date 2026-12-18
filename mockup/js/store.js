// データの読み書きと、タブどうしの知らせ。
// データは localStorage に置き、ログインしている人はタブごと（sessionStorage）に持つ。
// ほかのタブが書き換えると storage の知らせが届くので、描き直す（本実装の WebSocket の代わり）。
'use strict';

const Store = (() => {
  // 版ごとに置き場所を分ける（古いコードのタブが残っていても、互いに上書きし合わないように）
  const DATA_KEY = `chat-mock-data-v${DATA_VERSION}`;
  const EVENT_KEY = 'chat-mock-event-v1';
  const PRESENCE_KEY = 'chat-mock-presence-v1';
  const ME_KEY = 'chat-mock-me';
  const EPOCH_KEY = 'chat-mock-epoch';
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

  // 通信を切っている間（モックの帯）は、画面からの操作を失敗にする。モックの帯の操作は asMock で通す
  class OfflineError extends Error {
    constructor() {
      super('offline');
      this.name = 'OfflineError';
    }
  }
  let isOffline = () => false;
  let bypassing = false;
  const blocked = () => !bypassing && isOffline();
  function setOfflineCheck(fn) {
    isOffline = fn;
  }
  function asMock(fn) {
    bypassing = true;
    try {
      return fn();
    } finally {
      bypassing = false;
    }
  }

  /** データを書き換えて保存し、このタブとほかのタブに知らせる。event はほかのタブへの出来事（帯の表示など） */
  function update(mutate, event) {
    if (blocked()) throw new OfflineError();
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
  // ---- ログインの失敗の回数（F-05）。モックではタブの中だけで数える ----
  const ATTEMPTS_KEY = 'chat-mock-attempts';
  const LIMIT = 5;
  const WINDOW_MS = 15 * 60 * 1000;
  function attempts() {
    try {
      return JSON.parse(sessionStorage.getItem(ATTEMPTS_KEY) || '{}');
    } catch {
      return {};
    }
  }
  const keyOf = (username) => username.trim().toLowerCase();
  /** 止まっていれば、試せるようになる時刻（ミリ秒）。止まっていなければ null */
  function lockedUntil(username) {
    const rec = attempts()[keyOf(username)];
    return rec && rec.until && rec.until > Date.now() ? rec.until : null;
  }
  /** 失敗を数える。15分以内に5回になったら、5回目から15分止める（F-05・docs/redis.md 4章） */
  function recordFailure(username) {
    const all = attempts();
    const key = keyOf(username);
    const rec = all[key] && Array.isArray(all[key].fails) ? all[key] : { fails: [], until: null };
    const now = Date.now();
    rec.fails = [...rec.fails.filter((t) => now - t < WINDOW_MS), now];
    if (rec.fails.length >= LIMIT) {
      rec.until = now + WINDOW_MS;
      rec.fails = [];
    }
    all[key] = rec;
    sessionStorage.setItem(ATTEMPTS_KEY, JSON.stringify(all));
  }
  function clearFailures(username) {
    const all = attempts();
    delete all[keyOf(username)];
    sessionStorage.setItem(ATTEMPTS_KEY, JSON.stringify(all));
  }

  function startSession(u) {
    sessionStorage.setItem(ME_KEY, String(u.id));
    sessionStorage.setItem(EPOCH_KEY, String(u.sessionEpoch));
    heartbeat();
    notify();
  }

  /** ログイン。{ ok } か { error: 'wrong' | 'locked', until }。登録のない ID も同じように数える（AC-F02-2・F-05） */
  function login(username, password) {
    const name = keyOf(username);
    const until = lockedUntil(name);
    if (until) return { error: 'locked', until };
    const u = data.users.find((x) => x.username === name && !x.deletedAt);
    if (!u || password !== u.password) {
      recordFailure(name);
      const after = lockedUntil(name);
      return after ? { error: 'locked', until: after } : { error: 'wrong' };
    }
    clearFailures(name);
    startSession(u);
    return { ok: true };
  }

  /** モックの帯で人を切り替える（パスワードを確かめない） */
  function loginAs(userId) {
    const u = user(userId);
    if (u && !u.deletedAt) startSession(u);
  }

  /** このタブのログインがまだ有効か。別のタブでパスワードを変えた・退会したら無効（3.5） */
  function sessionValid() {
    const u = me();
    return Boolean(u && !u.deletedAt && String(u.sessionEpoch) === sessionStorage.getItem(EPOCH_KEY));
  }

  function logout({ silent = false } = {}) {
    // ログアウトしたら、自分のオンラインの時刻を消す（相手の画面ですぐ ○ になる）。タブを閉じたときは期限切れを待つ
    const id = meId();
    if (id) {
      const presence = readPresence();
      delete presence[id];
      localStorage.setItem(PRESENCE_KEY, JSON.stringify(presence));
    }
    sessionStorage.removeItem(ME_KEY);
    sessionStorage.removeItem(EPOCH_KEY);
    if (!silent) notify();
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
    if (blocked()) return; // 裏で動く処理は、切れている間は黙って何もしない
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
    if (blocked()) return; // 裏で動く処理は、切れている間は黙って何もしない
    const me = meId();
    const root = data.posts.find((p) => p.id === rootPostId);
    if (!root) return; // チャンネルごと消えた
    const list = replies(rootPostId);
    const last = list.length ? list[list.length - 1].seq : root.seq;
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
    if (blocked()) return; // 裏で動く処理は、切れている間は黙って何もしない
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

  // ---- アカウント（F-01・F-03・F-04） ----

  const bytes = (text) => new TextEncoder().encode(text).length;

  /** 新規登録の入力の誤り。項目ごとに文を返す（AC-F01-2・F01-3） */
  function signupErrors(username, password) {
    const errors = {};
    if (!/^[A-Za-z0-9_]{4,20}$/.test(username)) errors.username = 'ユーザーID は4〜20文字の半角英数字と _ で入力してください';
    else if (data.users.some((u) => u.username === username.toLowerCase())) errors.username = 'このユーザーID は使われています';
    const pw = passwordError(password);
    if (pw) errors.password = pw;
    return errors;
  }
  function passwordError(password) {
    const n = [...password].length;
    if (n < 8 || n > 72) return 'パスワードは8〜72文字で入力してください';
    if (bytes(password) > 72) return 'パスワードが長すぎます（日本語などは1文字で2〜4文字分になります）';
    return null;
  }

  function signup(username, password) {
    const errors = signupErrors(username, password);
    if (Object.keys(errors).length) return { errors };
    let created;
    const colors = ['#b45309', '#0f766e', '#7c3aed', '#be123c', '#1d4ed8', '#4d7c0f'];
    update((d) => {
      const id = nextId(d, 'user');
      const name = username.toLowerCase();
      created = { id, username: name, displayName: name, statusText: '', avatarColor: colors[id % colors.length], deletedAt: null, password, avatarUrl: null, sessionEpoch: 0 };
      d.users.push(created);
    });
    startSession(created);
    return { ok: true };
  }

  function profileErrors({ displayName, statusText }) {
    const errors = {};
    // 前後の空白は除いて保存するので、上限も除いたあとの文字数で数える
    const n = [...displayName.trim()].length;
    if (n < 1 || n > 30) errors.displayName = '表示名は1〜30文字で入力してください';
    if ([...statusText].length > 100) errors.statusText = 'ステータスは100文字までです';
    return errors;
  }
  function updateProfile(values) {
    const errors = profileErrors(values);
    if (Object.keys(errors).length) return { errors };
    update((d) => {
      const u = d.users.find((x) => x.id === meId());
      u.displayName = values.displayName.trim();
      u.statusText = values.statusText;
      u.avatarUrl = values.avatarUrl;
    });
    return { ok: true };
  }

  /** 今のパスワードを確かめる。失敗はログインの失敗と一緒に数える（AC-F05-5） */
  function checkPassword(password) {
    const u = me();
    const until = lockedUntil(u.username);
    if (until) return { error: 'locked', until };
    if (password !== u.password) {
      recordFailure(u.username);
      const after = lockedUntil(u.username);
      return after ? { error: 'locked', until: after } : { error: 'wrong' };
    }
    clearFailures(u.username);
    return { ok: true };
  }

  /** パスワードの変更。ほかのタブ（ほかのブラウザの代わり）はログアウトする（AC-F04-2） */
  function changePassword(current, next) {
    const check = checkPassword(current);
    if (!check.ok) return check;
    const err = passwordError(next);
    if (err) return { errors: { next: err } };
    update((d) => {
      const u = d.users.find((x) => x.id === meId());
      u.password = next;
      u.sessionEpoch += 1;
      sessionStorage.setItem(EPOCH_KEY, String(u.sessionEpoch));
    });
    return { ok: true };
  }

  /** 退会の前に知らせること：オーナーのワークスペースと、消えるプライベートチャンネル */
  function withdrawalInfo() {
    const id = meId();
    return {
      owned: data.workspaces.filter((w) => w.ownerId === id),
      lostChannels: data.channels.filter((c) => c.isPrivate && membership(c.conversationId, id)
        && data.conversationMembers.filter((m) => m.conversationId === c.conversationId).length === 1),
    };
  }

  function withdraw(password) {
    if (withdrawalInfo().owned.length) return { error: 'owner' };
    const check = checkPassword(password);
    if (!check.ok) return check;
    const id = meId();
    update((d) => {
      const u = d.users.find((x) => x.id === id);
      Object.assign(u, { deletedAt: new Date().toISOString(), displayName: '', statusText: '', avatarUrl: null, password: null });
      d.workspaceMembers.filter((m) => m.userId === id).forEach((m) => leaveWorkspaceIn(d, m.workspaceId, id));
    });
    logout();
    return { ok: true };
  }

  // ---- ワークスペース（F-10〜F-16） ----

  function workspaceNameError(name) {
    const n = [...name.trim()].length; // 前後の空白は除いて保存する
    return n < 1 || n > 50 ? '名前は1〜50文字で入力してください（空白だけは使えません）' : null;
  }

  function createWorkspace(name) {
    const err = workspaceNameError(name);
    if (err) return { errors: { name: err } };
    let result;
    update((d) => {
      const workspaceId = nextId(d, 'workspace');
      d.workspaces.push({ id: workspaceId, name: name.trim(), ownerId: meId() });
      d.workspaceMembers.push({ workspaceId, userId: meId() });
      const generalId = newChannelIn(d, workspaceId, { name: 'general', description: '全員が入るチャンネルです', isPrivate: false, isGeneral: true });
      result = { ok: true, workspaceId, generalId };
    });
    return result;
  }

  function renameWorkspace(workspaceId, name) {
    const err = workspaceNameError(name);
    if (err) return { errors: { name: err } };
    update((d) => { d.workspaces.find((w) => w.id === workspaceId).name = name.trim(); });
    return { ok: true };
  }

  const inviteOf = (workspaceId) => data.workspaceInvites.find((i) => i.workspaceId === workspaceId && Date.parse(i.expiresAt) > Date.now()) || null;

  /** 招待リンクを発行する（発行し直す）。前のリンクは使えなくなる（F-11） */
  function issueInvite(workspaceId) {
    update((d) => {
      d.workspaceInvites = d.workspaceInvites.filter((i) => i.workspaceId !== workspaceId);
      d.workspaceInvites.push({ workspaceId, token: crypto.randomUUID().replaceAll('-', ''), expiresAt: new Date(Date.now() + 7 * 86400000).toISOString() });
    });
  }
  function revokeInvite(workspaceId) {
    update((d) => { d.workspaceInvites = d.workspaceInvites.filter((i) => i.workspaceId !== workspaceId); });
  }

  /** 招待リンクの中身。使えないものはすべて null（名前を出さない。AC-F12-4） */
  function inviteInfo(token) {
    const inv = data.workspaceInvites.find((i) => i.token === token && Date.parse(i.expiresAt) > Date.now());
    if (!inv) return null;
    const ws = workspace(inv.workspaceId);
    return { workspace: ws, memberCount: data.workspaceMembers.filter((m) => m.workspaceId === ws.id).length };
  }

  function joinByToken(token) {
    const info = inviteInfo(token);
    if (!info) return { error: 'invalid' };
    const wsId = info.workspace.id;
    const general = data.channels.find((c) => c.workspaceId === wsId && c.isGeneral).conversationId;
    if (!isWorkspaceMember(wsId, meId())) {
      update((d) => {
        d.workspaceMembers.push({ workspaceId: wsId, userId: meId() });
        joinIn(d, general, meId());
      });
    }
    return { ok: true, workspaceId: wsId, generalId: general };
  }

  /** ワークスペースから抜ける（退出・キック・退会で共通）。DM の参加は残す（戻ったときにまた見られる。F-12） */
  function leaveWorkspaceIn(d, workspaceId, userId) {
    d.workspaceMembers = d.workspaceMembers.filter((m) => !(m.workspaceId === workspaceId && m.userId === userId));
    d.channels.filter((c) => c.workspaceId === workspaceId).forEach((c) => leaveIn(d, c.conversationId, userId));
  }

  function kick(workspaceId, userId) {
    update((d) => {
      leaveWorkspaceIn(d, workspaceId, userId);
      // キックしたら、そのときの招待リンクも無効にする（F-15）
      d.workspaceInvites = d.workspaceInvites.filter((i) => i.workspaceId !== workspaceId);
    });
  }
  function leaveWorkspace(workspaceId) {
    if (workspace(workspaceId).ownerId === meId()) return { error: 'owner' };
    update((d) => leaveWorkspaceIn(d, workspaceId, meId()));
    return { ok: true };
  }
  function transferOwner(workspaceId, userId) {
    update((d) => {
      const ws = d.workspaces.find((w) => w.id === workspaceId);
      if (ws.ownerId !== meId() || !d.workspaceMembers.some((m) => m.workspaceId === workspaceId && m.userId === userId)) return;
      ws.ownerId = userId;
    });
  }
  function deleteWorkspace(workspaceId) {
    update((d) => {
      d.conversations.filter((c) => c.workspaceId === workspaceId).forEach((c) => purgeIn(d, c.id));
      d.workspaces = d.workspaces.filter((w) => w.id !== workspaceId);
      d.workspaceMembers = d.workspaceMembers.filter((m) => m.workspaceId !== workspaceId);
      d.workspaceInvites = d.workspaceInvites.filter((i) => i.workspaceId !== workspaceId);
    });
  }

  /** メンバー一覧：オーナーを先頭に、あとは表示名の順（F-14） */
  function membersOf(workspaceId) {
    const ownerId = workspace(workspaceId).ownerId;
    return data.workspaceMembers
      .filter((m) => m.workspaceId === workspaceId)
      .map((m) => user(m.userId))
      .filter((u) => !u.deletedAt)
      .sort((a, b) => (a.id === ownerId ? -1 : b.id === ownerId ? 1 : a.displayName.localeCompare(b.displayName, 'ja')));
  }

  // ---- チャンネル（F-20〜F-27・F-55） ----

  function newChannelIn(d, workspaceId, { name, description, isPrivate, isGeneral = false }) {
    const id = nextId(d, 'conversation');
    d.conversations.push({ id, workspaceId, kind: 'channel', lastSeq: 0, lastPostAt: null });
    d.channels.push({ conversationId: id, workspaceId, name, description, isPrivate, isGeneral });
    joinIn(d, id, meId());
    return id;
  }

  function joinIn(d, conversationId, userId) {
    if (d.conversationMembers.some((m) => m.conversationId === conversationId && m.userId === userId)) return;
    const conv = d.conversations.find((c) => c.id === conversationId);
    // 参加すると過去の投稿も読める。未読にはしない
    d.conversationMembers.push({ conversationId, userId, joinedSeq: conv.lastSeq, readSeq: conv.lastSeq, maxReadSeq: conv.lastSeq, isMuted: false });
  }

  /** チャンネルから抜ける。プライベートで0人になったら消す（F-22） */
  function leaveIn(d, conversationId, userId) {
    d.conversationMembers = d.conversationMembers.filter((m) => !(m.conversationId === conversationId && m.userId === userId));
    d.activityItems = d.activityItems.filter((a) => !(a.userId === userId && a.conversationId === conversationId));
    const ch = d.channels.find((c) => c.conversationId === conversationId);
    if (ch && ch.isPrivate && !d.conversationMembers.some((m) => m.conversationId === conversationId)) purgeIn(d, conversationId);
  }

  /** 会話と、その投稿・添付・通知をすべて消す */
  function purgeIn(d, conversationId) {
    const postIds = new Set(d.posts.filter((p) => p.conversationId === conversationId).map((p) => p.id));
    d.posts = d.posts.filter((p) => p.conversationId !== conversationId);
    d.reactions = d.reactions.filter((r) => !postIds.has(r.postId));
    d.postMentions = d.postMentions.filter((m) => !postIds.has(m.postId));
    d.threadMembers = d.threadMembers.filter((t) => !postIds.has(t.rootPostId));
    d.activityItems = d.activityItems.filter((a) => a.conversationId !== conversationId);
    d.conversationMembers = d.conversationMembers.filter((m) => m.conversationId !== conversationId);
    d.channels = d.channels.filter((c) => c.conversationId !== conversationId);
    d.dms = d.dms.filter((x) => x.conversationId !== conversationId);
    d.conversations = d.conversations.filter((c) => c.id !== conversationId);
  }

  /** チャンネルの名前と説明の誤り（F-20・F-25） */
  function channelErrors(workspaceId, { name, description }, exceptId = null) {
    const errors = {};
    const n = [...name].length;
    if (n < 1 || n > 50) errors.name = '名前は1〜50文字で入力してください';
    else if (/[\s#@]/.test(name)) errors.name = '名前に空白と # @ は使えません';
    else if (data.channels.some((c) => c.workspaceId === workspaceId && c.conversationId !== exceptId && c.name === name.toLowerCase())) errors.name = 'この名前のチャンネルはすでにあります';
    if ([...description].length > 250) errors.description = '説明は250文字までです';
    return errors;
  }

  function createChannel(workspaceId, values) {
    const errors = channelErrors(workspaceId, values);
    if (Object.keys(errors).length) return { errors };
    let id;
    update((d) => { id = newChannelIn(d, workspaceId, { name: values.name.toLowerCase(), description: values.description, isPrivate: values.isPrivate }); });
    return { ok: true, id };
  }
  function editChannel(conversationId, values) {
    const ch = channel(conversationId);
    const errors = channelErrors(ch.workspaceId, ch.isGeneral ? { ...values, name: ch.name } : values, conversationId);
    if (Object.keys(errors).length) return { errors };
    update((d) => {
      const c = d.channels.find((x) => x.conversationId === conversationId);
      if (!c.isGeneral) c.name = values.name.toLowerCase(); // #general は説明だけ（F-26）
      c.description = values.description;
    });
    return { ok: true };
  }
  function deleteChannel(conversationId) {
    if (channel(conversationId).isGeneral) return;
    update((d) => purgeIn(d, conversationId));
  }
  function joinChannel(conversationId) {
    update((d) => joinIn(d, conversationId, meId()));
  }
  function leaveChannel(conversationId) {
    if (channel(conversationId).isGeneral) return;
    update((d) => leaveIn(d, conversationId, meId()));
  }
  function setPrivate(conversationId, isPrivate) {
    if (channel(conversationId).isGeneral) return;
    update((d) => { d.channels.find((c) => c.conversationId === conversationId).isPrivate = isPrivate; });
  }
  function addMembers(conversationId, userIds) {
    update((d) => userIds.forEach((id) => joinIn(d, conversationId, id)));
  }
  function removeMember(conversationId, userId) {
    if (channel(conversationId).isGeneral) return;
    update((d) => leaveIn(d, conversationId, userId));
  }
  function setMuted(conversationId, isMuted) {
    update((d) => {
      const m = d.conversationMembers.find((x) => x.conversationId === conversationId && x.userId === meId());
      if (m) m.isMuted = isMuted;
    });
  }

  /** チャンネルを探す：パブリックの全部と、参加しているプライベート（F-22） */
  function channelsOf(workspaceId, userId) {
    return data.channels
      .filter((c) => c.workspaceId === workspaceId && (!c.isPrivate || membership(c.conversationId, userId)))
      .map((c) => ({ ...c, memberCount: conversationMembersOf(c.conversationId).length, joined: Boolean(membership(c.conversationId, userId)) }))
      .sort((a, b) => (a.isGeneral ? -1 : b.isGeneral ? 1 : a.name.localeCompare(b.name, 'ja')));
  }

  // ---- DM（F-31） ----

  /** その人との DM を開く。なければ作る */
  function openDm(workspaceId, otherId) {
    const [low, high] = [meId(), otherId].sort((a, b) => a - b);
    const found = data.dms.find((x) => x.workspaceId === workspaceId && x.userLowId === low && x.userHighId === high);
    if (found) return found.conversationId;
    let id;
    update((d) => {
      id = nextId(d, 'conversation');
      d.conversations.push({ id, workspaceId, kind: 'dm', lastSeq: 0, lastPostAt: null });
      d.dms.push({ conversationId: id, workspaceId, userLowId: low, userHighId: high });
      joinIn(d, id, low);
      if (high !== low) joinIn(d, id, high);
    });
    return id;
  }

  // ---- 検索（F-38・F-43） ----

  const dayKey = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Tokyo' });

  /** 見られる会話の投稿から、すべての語を含むものを新しい順に。日付は日本時間で、始まりと終わりの日を含む */
  function search(workspaceId, { q = '', from = null, in: inId = null, after = '', before = '' }) {
    const terms = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return data.posts
      .filter((p) => {
        const c = conversation(p.conversationId);
        if (!c || c.workspaceId !== workspaceId || !canSee(c.id, meId()) || p.deletedAt) return false;
        if (from && p.authorId !== from) return false;
        if (inId && p.conversationId !== inId) return false;
        const day = dayKey.format(new Date(p.createdAt));
        if (after && day < after) return false;
        if (before && day > before) return false;
        const body = p.body.toLowerCase();
        return terms.every((t) => body.includes(t));
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  // ---- メンションと返信の一覧（F-54） ----

  function activityList(workspaceId, userId) {
    return data.activityItems
      .filter((a) => a.userId === userId && a.workspaceId === workspaceId && canSee(a.conversationId, userId))
      .map((a) => ({ ...a, post: data.posts.find((p) => p.id === a.postId) }))
      .filter((a) => a.post && !a.post.deletedAt)
      .sort((a, b) => b.post.createdAt.localeCompare(a.post.createdAt));
  }

  return {
    get data() {
      return data;
    },
    update,
    reset,
    setOfflineCheck,
    asMock,
    nextId,
    subscribe: (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    onEvent: (fn) => eventListeners.add(fn),
    meId,
    me,
    login,
    loginAs,
    logout,
    sessionValid,
    lockedUntil,
    clearFailures,
    signupErrors,
    signup,
    profileErrors,
    updateProfile,
    checkPassword,
    changePassword,
    withdrawalInfo,
    withdraw,
    createWorkspace,
    renameWorkspace,
    inviteOf,
    issueInvite,
    revokeInvite,
    inviteInfo,
    joinByToken,
    kick,
    leaveWorkspace,
    transferOwner,
    deleteWorkspace,
    membersOf,
    channelErrors,
    createChannel,
    editChannel,
    deleteChannel,
    joinChannel,
    leaveChannel,
    setPrivate,
    addMembers,
    removeMember,
    setMuted,
    channelsOf,
    openDm,
    search,
    activityList,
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
