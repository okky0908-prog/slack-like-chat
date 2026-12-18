// 画面の切り替え（URL のハッシュ）と、モックの帯。
'use strict';

(() => {
  const { h } = UI;
  const app = document.getElementById('app');
  const local = { offline: false }; // このタブだけの状態（切断中）

  /** #/w/1/c/2?thread=3 を、道と問い合わせに分ける */
  function parseHash() {
    const raw = location.hash.slice(1) || '/';
    const [path, search = ''] = raw.split('?');
    return { path, parts: path.split('/').filter(Boolean), query: new URLSearchParams(search) };
  }

  const lastKey = (userId) => `chat-mock-last-${userId}`;
  function rememberLast(userId, workspaceId, conversationId) {
    const last = JSON.parse(localStorage.getItem(lastKey(userId)) || '{}');
    last.workspaceId = workspaceId;
    if (conversationId) last[workspaceId] = conversationId;
    localStorage.setItem(lastKey(userId), JSON.stringify(last));
  }
  const readLast = (userId) => JSON.parse(localStorage.getItem(lastKey(userId)) || '{}');

  function generalOf(workspaceId) {
    return Store.data.channels.find((c) => c.workspaceId === workspaceId && c.isGeneral).conversationId;
  }

  /** 画面を決める。移るときは { redirect } を返す */
  function route() {
    const { path, parts, query } = parseHash();
    const me = Store.me();
    const authOnly = ['login', 'signup'];

    if (!me) {
      if (authOnly.includes(parts[0])) return { screen: Screens.login({ next: query.get('next') }), title: 'ログイン', bare: true };
      if (parts[0] === 'invite') return { screen: Screens.later({ title: '招待', pr: 3, bare: true }).main, title: '招待', bare: true };
      return { redirect: `#/login?next=${encodeURIComponent(`#${location.hash.slice(1) || '/'}`)}` };
    }
    if (authOnly.includes(parts[0])) return { redirect: '#/' };

    if (path === '/' || parts.length === 0) {
      const last = readLast(me.id);
      const list = Store.workspacesOf(me.id);
      const target = list.find((w) => w.id === last.workspaceId) || list[0];
      if (!target) return { screen: Screens.noWorkspace(), title: 'ワークスペースがありません', bare: true };
      return { redirect: `#/w/${target.id}` };
    }

    if (parts[0] === 'settings') {
      const title = parts[1] === 'profile' ? 'プロフィールの設定' : parts[1] === 'account' ? 'アカウントの設定' : null;
      if (!title) return { screen: Screens.notFound(), title: '見つかりません', bare: true };
      return { screen: Screens.later({ title, pr: 3, bare: true }).main, title, bare: true };
    }

    if (parts[0] !== 'w') return { screen: Screens.notFound(), title: '見つかりません', bare: true };
    const workspaceId = Number(parts[1]);
    if (!Store.isWorkspaceMember(workspaceId, me.id)) return { screen: Screens.notFound(), title: '見つかりません', bare: true };

    if (parts.length === 2) {
      const last = readLast(me.id)[workspaceId];
      const id = last && Store.canSee(last, me.id) ? last : generalOf(workspaceId);
      return { redirect: `#/w/${workspaceId}/${Store.channel(id) ? 'c' : 'd'}/${id}` };
    }

    const kind = parts[2];
    let view;
    let activeId = kind;
    if (kind === 'c' || kind === 'd') {
      const conversationId = Number(parts[3]);
      const conv = Store.conversation(conversationId);
      const kindOk = conv && conv.workspaceId === workspaceId && (kind === 'c') === (conv.kind === 'channel');
      if (!kindOk || !Store.canSee(conversationId, me.id)) return { screen: Screens.notFound(), title: '見つかりません', bare: true };
      rememberLast(me.id, workspaceId, conversationId);
      view = Screens.conversationScreen({ workspaceId, conversationId, query });
      activeId = conversationId;
    } else {
      const titles = { channels: 'チャンネルを探す', members: 'メンバー', activity: 'メンションと返信', search: '検索', settings: 'ワークスペースの設定' };
      if (!titles[kind]) return { screen: Screens.notFound(), title: '見つかりません', bare: true };
      rememberLast(me.id, workspaceId);
      view = Screens.later({ title: titles[kind], pr: 3 });
    }
    const ws = Store.workspace(workspaceId);
    return {
      screen: Screens.workspaceFrame({ workspaceId, activeId, main: view.main, thread: view.thread }),
      title: `${view.title} - ${ws.name}`,
      workspaceId,
    };
  }

  /** タブの題名：開いているワークスペースの、DM の未読とメンションと返信の数の合計 */
  function tabTitle(title, workspaceId) {
    if (!workspaceId) return title;
    const side = Store.sidebar(workspaceId, Store.meId());
    const total = side.activity + side.dms.reduce((n, d) => n + d.unread, 0);
    return total ? `(${UI.count(total)}) ${title}` : title;
  }

  let lastPath = null;
  function render() {
    const result = route();
    if (result.redirect) {
      location.replace(result.redirect);
      return;
    }
    // 描き直しても、スクロールの位置とフォーカスを残す
    const scrollers = [...app.querySelectorAll('[data-keep-scroll]')].map((el) => [el.dataset.keepScroll, el.scrollTop]);
    const focusedKey = document.activeElement?.dataset?.key;
    // 入力欄は id で覚えて、描き直したあとに値・フォーカス・選択範囲を戻す（ほかのタブの知らせで消えないように）
    const fields = [...app.querySelectorAll('input[id], textarea[id], select[id]')].map((el) => [el.id, el.type === 'checkbox' ? el.checked : el.value]);
    const active = document.activeElement;
    const focusedField = active && active.id && app.contains(active) && /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName)
      ? { id: active.id, start: active.selectionStart, end: active.selectionEnd }
      : null;
    const samePath = location.hash === lastPath;
    const drawerOpen = Boolean(app.querySelector('.ws.drawer-open'));
    app.replaceChildren(
      Store.data.mock.redisDown ? redisDownScreen() : result.screen,
    );
    scrollers.forEach(([key, top]) => {
      const el = app.querySelector(`[data-keep-scroll="${key}"]`);
      if (el) el.scrollTop = top;
    });
    if (samePath) {
      if (drawerOpen) app.querySelector('.ws')?.classList.add('drawer-open');
      fields.forEach(([id, value]) => {
        const el = document.getElementById(id);
        if (!el || !app.contains(el)) return;
        if (el.type === 'checkbox') el.checked = value;
        else el.value = value;
      });
    }
    document.title = tabTitle(result.title, result.workspaceId);
    renderMockbar();
    renderOffline();
    const path = location.hash;
    if (path !== lastPath) {
      lastPath = path;
      UI.focusHeading(app);
    } else if (focusedField) {
      const el = document.getElementById(focusedField.id);
      if (el) {
        el.focus();
        if (typeof focusedField.start === 'number' && el.setSelectionRange) el.setSelectionRange(focusedField.start, focusedField.end);
      }
    } else if (focusedKey) {
      app.querySelector(`[data-key="${focusedKey}"]`)?.focus();
    }
  }

  // ---- 切断中と Redis の全停止（3.4） ----

  function renderOffline() {
    document.getElementById('offline').hidden = !local.offline;
  }

  function redisDownScreen() {
    return h('main', { class: 'auth' },
      h('div', { class: 'auth-card', role: 'alert' },
        h('h1', {}, 'ただいま利用できません'),
        h('p', {}, '少し時間をおいて、もう一度試してください。書いた投稿は失われていません。'),
        h('button', { class: 'button button-primary', onClick: () => { if (Store.data.mock.redisDown) UI.toast('まだ利用できません', { kind: 'error' }); } }, 'もう一度試す')));
  }

  // ---- モックの帯 ----

  function renderMockbar() {
    const bar = document.getElementById('mockbar');
    const me = Store.me();
    const users = Store.data.users.filter((u) => !u.deletedAt);
    const select = h('select', {
      'aria-label': 'このタブの人',
      name: 'mock-user',
      onChange: (e) => {
        const u = Store.user(Number(e.target.value));
        if (!u) { Store.logout(); location.hash = '#/login'; return; }
        Store.login(u.username, DEMO_PASSWORD);
        location.hash = '#/';
      },
    },
    h('option', { value: '' }, '（ログアウト）'),
    users.map((u) => h('option', { value: u.id, selected: me && me.id === u.id }, `${u.displayName}（${u.username}）`)));
    bar.replaceChildren(
      h('span', { class: 'mock-label' }, 'モック'),
      h('label', {}, 'このタブの人 ', select),
      h('button', { class: 'mock-button', onClick: () => window.open(location.href, '_blank') }, '別のタブで開く'),
      h('button', { class: 'mock-button', 'aria-pressed': String(local.offline), onClick: () => { local.offline = !local.offline; render(); } }, local.offline ? '通信を戻す' : '通信を切る'),
      h('button', {
        class: 'mock-button',
        'aria-pressed': String(Store.data.mock.redisDown),
        onClick: () => Store.update((d) => { d.mock.redisDown = !d.mock.redisDown; }),
      }, Store.data.mock.redisDown ? 'Redis を戻す' : 'Redis を止める'),
      h('button', { class: 'mock-button', onClick: () => UI.confirm({ title: '初期データに戻す', message: 'すべてのタブのデータを初期データに戻します。', okLabel: '戻す', onOk: () => Store.reset() }) }, '初期データに戻す'));
  }

  // ほかのタブからの出来事
  Store.onEvent((event) => {
    if (event.type === 'reset') UI.toast('初期データに戻しました');
  });

  Store.subscribe(render);
  window.addEventListener('hashchange', render);
  // オンライン状態の表示を、期限（store.js の ONLINE_MS）が切れたあとに描き直す
  setInterval(render, 15 * 1000);
  render();
})();
