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
        if (parsed.version === 1) return parsed;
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
    mutate(data);
    localStorage.setItem(DATA_KEY, JSON.stringify(data));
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

  function nextId(kind) {
    const id = data.nextIds[kind];
    data.nextIds[kind] += 1;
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
  };
})();
