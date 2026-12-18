// 画面の切り替え（URL のハッシュ）と、モックの帯。
'use strict';

(() => {
  const { h } = UI;
  const app = document.getElementById('app');
  // このタブだけの状態：切断中、読み込みを遅くする、取得を失敗させる
  const local = { offline: false, slow: false, fetchFail: false };
  window.MockState = local;
  Store.setOfflineCheck(() => local.offline);
  // 切れている間の操作は、帯に理由を出して何も変えない（3.4 操作の失敗）
  window.addEventListener('error', (e) => {
    if (e.error?.name !== 'OfflineError') return;
    e.preventDefault();
    UI.toast('通信できませんでした。つながってから、もう一度試してください', { kind: 'error' });
  });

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
    const authOnly = ['login', 'signup'];
    let toast = null;

    // 別のタブでパスワードを変えた・退会したら、このタブはログアウトする（3.5）。書きかけの文は残す
    if (Store.me() && !Store.sessionValid()) {
      Store.logout({ silent: true });
      toast = 'もう一度ログインしてください';
    }
    const me = Store.me();

    if (!me || parts[0] !== 'w') Conversation.leave();
    if (!(parts[0] === 'settings' && parts[1] === 'profile')) Pages.leaveProfile();
    if (parts[0] === 'invite') {
      const token = parts[1] || '';
      const info = Store.inviteInfo(token);
      // 参加済みの人は、そのワークスペースへ移る（AC-F12-3）
      if (me && info && Store.isWorkspaceMember(info.workspace.id, me.id)) return { redirect: `#/w/${info.workspace.id}` };
      return { screen: Pages.invite({ token }), title: '招待', bare: true };
    }
    if (!me) {
      if (parts[0] === 'login') return { screen: Screens.login({ next: query.get('next') }), title: 'ログイン', bare: true };
      if (parts[0] === 'signup') return { screen: Pages.signup({ next: query.get('next') }), title: '新規登録', bare: true };
      return { redirect: `#/login?next=${encodeURIComponent(`#${location.hash.slice(1) || '/'}`)}`, toast };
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
      return { screen: parts[1] === 'profile' ? Pages.profile() : Pages.account(), title, bare: true };
    }

    if (parts[0] !== 'w') return { screen: Screens.notFound(), title: '見つかりません', bare: true };
    const workspaceId = Number(parts[1]);
    // 見ていた場所が、データの変化で見られなくなったら、次の場所へ移って理由を出す（3.5）
    const lost = lostAccess(workspaceId, Number(parts[3]) || null);
    if (lost) return lost;
    if (!Store.isWorkspaceMember(workspaceId, me.id)) return { screen: Screens.notFound(), title: '見つかりません', bare: true };

    if (parts.length === 2) {
      const last = readLast(me.id)[workspaceId];
      const id = last && Store.canSee(last, me.id) ? last : generalOf(workspaceId);
      return { redirect: `#/w/${workspaceId}/${Store.channel(id) ? 'c' : 'd'}/${id}` };
    }

    const kind = parts[2];
    let view;
    let activeId = kind;
    if (kind !== 'c' && kind !== 'd') Conversation.leave();
    if (kind === 'c' || kind === 'd') {
      const conversationId = Number(parts[3]);
      const conv = Store.conversation(conversationId);
      const kindOk = conv && conv.workspaceId === workspaceId && (kind === 'c') === (conv.kind === 'channel');
      if (!kindOk || !Store.canSee(conversationId, me.id)) return { screen: Screens.notFound(), title: '見つかりません', bare: true };
      rememberLast(me.id, workspaceId, conversationId);
      view = Screens.conversationScreen({ workspaceId, conversationId, query });
      activeId = conversationId;
    } else {
      const pages = { channels: Pages.channels, members: Pages.members, activity: Pages.activity, search: Pages.search, settings: Pages.workspaceSettings };
      if (!pages[kind] || parts.length > 3) return { screen: Screens.notFound(), title: '見つかりません', bare: true };
      rememberLast(me.id, workspaceId);
      view = pages[kind]({ workspaceId, query });
    }
    view = loadState(view);
    const ws = Store.workspace(workspaceId);
    const conv = kind === 'c' || kind === 'd' ? Number(parts[3]) : null;
    viewing = { hash: location.hash, workspaceId, workspaceName: ws.name, conversationId: conv, conversationName: conv ? Store.conversationName(conv, me.id) : null, isChannel: kind === 'c' };
    return {
      screen: Screens.workspaceFrame({ workspaceId, activeId, main: view.main, thread: view.thread }),
      title: `${view.title} - ${ws.name}`,
      workspaceId,
    };
  }

  // 直前に見ていた場所（見られなくなったことに気づくため）
  let viewing = null;

  function lostAccess(workspaceId, conversationId) {
    const was = viewing;
    if (!was || was.hash !== location.hash || was.workspaceId !== workspaceId) return null;
    const me = Store.me();
    if (!Store.isWorkspaceMember(workspaceId, me.id)) {
      viewing = null;
      const deleted = !Store.workspace(workspaceId);
      return { redirect: '#/', toast: deleted ? `${was.workspaceName}は削除されました` : `${was.workspaceName}から退出させられました` };
    }
    if (conversationId && was.conversationId === conversationId && !Store.canSee(conversationId, me.id)) {
      viewing = null;
      const label = was.isChannel ? `#${was.conversationName}` : was.conversationName;
      const deleted = !Store.conversation(conversationId);
      return { redirect: `#/w/${workspaceId}/c/${generalOf(workspaceId)}`, toast: deleted ? `${label}は削除されました` : `${label}から外されました` };
    }
    return null;
  }

  // ---- 読み込み中と取得の失敗（3.4）。本体だけを置き換え、サイドバーは使えるままにする ----

  const LOAD_MS = 1200;
  const SKELETON_AFTER_MS = 300; // これより早く終われば灰色の枠を出さない
  // 読み込み中の画面は1つだけ持つ。途中で離れたら、戻ったときに最初から読み込み直す
  let loading = null;
  const loaded = new Set();
  let loadTimer = null;

  function loadState(view) {
    if (local.fetchFail) return { ...view, main: failPane(view.title), thread: null };
    const key = location.hash;
    if (!local.slow) return view;
    if (loaded.has(key)) {
      loading = null;
      return view;
    }
    if (loading?.key !== key) loading = { key, start: Date.now() };
    const elapsed = Date.now() - loading.start;
    if (elapsed >= LOAD_MS) {
      loaded.add(key);
      return view;
    }
    clearTimeout(loadTimer);
    loadTimer = setTimeout(render, (elapsed < SKELETON_AFTER_MS ? SKELETON_AFTER_MS : LOAD_MS) - elapsed);
    return { ...view, main: busyPane(view.title, elapsed >= SKELETON_AFTER_MS), thread: null };
  }

  function busyPane(title, showSkeleton) {
    return h('section', { class: 'main', 'aria-label': '本体', 'aria-busy': 'true' },
      Screens.mainHeader({ title }),
      h('div', { class: 'skeleton' },
        h('p', { class: 'visually-hidden', role: 'status' }, '読み込み中'),
        showSkeleton ? [1, 2, 3, 4, 5].map((i) => h('div', { class: 'skeleton-row', 'aria-hidden': 'true' },
          h('span', { class: 'skeleton-avatar' }),
          h('span', { class: 'skeleton-lines' }, h('span', { style: `width:${30 + (i % 3) * 10}%` }), h('span', { style: `width:${55 + (i % 2) * 30}%` })))) : null));
  }

  function failPane(title) {
    return h('section', { class: 'main', 'aria-label': '本体' },
      Screens.mainHeader({ title }),
      h('div', { class: 'load-error', role: 'alert' },
        h('p', {}, '読み込めませんでした。通信の状態を確かめて、もう一度試してください。'),
        h('button', {
          class: 'button button-primary',
          onClick: () => {
            if (local.fetchFail) UI.toast('まだ読み込めません', { kind: 'error' });
            render();
          },
        }, 'もう一度試す')));
  }

  /** タブの題名：開いているワークスペースの、DM の未読とメンションと返信の数の合計 */
  function tabTitle(title, workspaceId) {
    if (!workspaceId) return title;
    const side = Store.sidebar(workspaceId, Store.meId());
    const total = side.activity + side.dms.reduce((n, d) => n + d.unread, 0);
    return total ? `(${UI.count(total)}) ${title}` : title;
  }

  let lastPath = null;
  // 日本語の変換中に描き直すと変換が切れるので、変換を決めるまで待つ
  let composing = false;
  let renderWaiting = false;
  document.addEventListener('compositionstart', () => { composing = true; });
  document.addEventListener('compositionend', () => {
    composing = false;
    if (renderWaiting) {
      renderWaiting = false;
      setTimeout(render, 0);
    }
  });
  function render() {
    if (composing) {
      renderWaiting = true;
      return;
    }
    const result = route();
    if (result.redirect) {
      if (result.toast) UI.toast(result.toast);
      location.replace(result.redirect);
      return;
    }
    // 描き直しても、スクロールの位置とフォーカスを残す
    const scrollers = [...app.querySelectorAll('[data-keep-scroll]')].map((el) => [el.dataset.keepScroll, el.scrollTop]);
    const focusedKey = document.activeElement?.dataset?.key;
    // 投稿の中のボタンなど、id のない要素のフォーカスも描き直しのあとに戻す
    const focusedMark = app.contains(document.activeElement) ? UI.locate(document.activeElement) : null;
    // 入力欄は id で覚えて、描き直したあとに値・フォーカス・選択範囲を戻す（ほかのタブの知らせで消えないように）
    // ファイルの選択欄は値を入れられないので除く
    const fields = [...app.querySelectorAll('input[id]:not([type=file]), textarea[id], select[id]')].map((el) => [el.id, el.type === 'checkbox' ? el.checked : el.value]);
    const active = document.activeElement;
    const focusedField = active && active.id && app.contains(active) && /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName)
      ? { id: active.id, start: active.selectionStart, end: active.selectionEnd }
      : null;
    const samePath = location.hash === lastPath;
    const drawerOpen = Boolean(app.querySelector('.ws.drawer-open'));
    const convSnap = Conversation.snapshot();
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
    if (!Store.data.mock.redisDown) Conversation.restore(convSnap, samePath);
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
    } else if (focusedMark && !document.querySelector('.backdrop')) {
      UI.find(focusedMark)?.focus({ preventScroll: true });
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
        Store.loginAs(u.id);
        location.hash = '#/';
      },
    },
    h('option', { value: '' }, '（ログアウト）'),
    users.map((u) => h('option', { value: u.id, selected: me && me.id === u.id }, `${u.displayName}（${u.username}）`)));
    bar.replaceChildren(
      h('span', { class: 'mock-label' }, 'モック'),
      h('label', {}, 'このタブの人 ', select),
      h('button', { class: 'mock-button', onClick: () => window.open(location.href, '_blank') }, '別のタブで開く'),
      ...othersButtons(),
      h('button', { class: 'mock-button', 'aria-pressed': String(local.slow), onClick: () => { local.slow = !local.slow; loaded.clear(); loading = null; render(); } }, '読み込みを遅くする'),
      h('button', { class: 'mock-button', 'aria-pressed': String(local.fetchFail), onClick: () => { local.fetchFail = !local.fetchFail; render(); } }, '取得を失敗させる'),
      h('button', { class: 'mock-button', 'aria-pressed': String(local.offline), onClick: () => { local.offline = !local.offline; render(); } }, local.offline ? '通信を戻す' : '通信を切る'),
      h('button', {
        class: 'mock-button',
        'aria-pressed': String(Store.data.mock.redisDown),
        onClick: () => Store.asMock(() => Store.update((d) => { d.mock.redisDown = !d.mock.redisDown; })),
      }, Store.data.mock.redisDown ? 'Redis を戻す' : 'Redis を止める'),
      h('button', { class: 'mock-button', onClick: () => UI.confirm({ title: '初期データに戻す', message: 'すべてのタブのデータを初期データに戻します。', okLabel: '戻す', onOk: () => Store.asMock(() => Store.reset()) }) }, '初期データに戻す'));
  }

  // 開いている会話で、ほかの人の投稿・入力中を起こす（スレッドを開いていればスレッドに）
  const SAMPLE_BODIES = [
    '了解です！',
    '確認しました。**明日まで**に見ておきます',
    '@{me} これ見てもらえますか？',
    '参考：https://example.com/docs',
    '- 案A\n- 案B\n- 案C',
  ];
  function currentPlace() {
    const { parts, query } = parseHash();
    if (parts[0] !== 'w' || (parts[2] !== 'c' && parts[2] !== 'd')) return null;
    const conversationId = Number(parts[3]);
    if (!Store.conversation(conversationId)) return null;
    const rootId = Number(query.get('thread')) || null;
    const others = Store.conversationMembersOf(conversationId).filter((u) => u.id !== Store.meId());
    return others.length ? { conversationId, rootId, other: others[Math.floor(Math.random() * others.length)] } : null;
  }
  function othersButtons() {
    const place = Store.me() ? currentPlace() : null;
    if (!place) return [];
    return [
      h('button', {
        class: 'mock-button',
        onClick: () => {
          const p = currentPlace();
          const body = SAMPLE_BODIES[Math.floor(Math.random() * SAMPLE_BODIES.length)].replace('{me}', Store.me().username);
          Store.asMock(() => Store.addPost({ conversationId: p.conversationId, parentId: p.rootId, body, authorId: p.other.id }));
        },
      }, place.rootId ? 'ほかの人が返信する' : 'ほかの人が投稿する'),
      h('button', { class: 'mock-button', onClick: () => { const p = currentPlace(); Store.asMock(() => Store.setTyping(p.conversationId, p.rootId, p.other.id)); } }, '入力中にする'),
    ];
  }

  // ほかのタブからの出来事
  Store.onEvent((event) => {
    if (event.type === 'reset') UI.toast('初期データに戻しました');
  });

  Store.subscribe(render);
  window.addEventListener('hashchange', render);
  // オンライン状態の表示を、期限（store.js の ONLINE_MS）が切れたあとに描き直す
  setInterval(render, 15 * 1000);
  window.App = { render };
  render();
})();
