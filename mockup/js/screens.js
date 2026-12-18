// 各画面。docs/screens.md の ID を関数の名前に付ける。
'use strict';

const Screens = (() => {
  const { h } = UI;

  // ---- S-01 ログイン ----

  function login({ next }) {
    const error = h('p', { class: 'field-error', id: 'login-error', role: 'alert' });
    const username = h('input', { id: 'username', name: 'username', autocomplete: 'username', required: true });
    const password = h('input', { id: 'password', name: 'password', type: 'password', autocomplete: 'current-password', required: true });
    const toggle = h('button', {
      type: 'button',
      class: 'link-button',
      'aria-pressed': 'false',
      onClick: () => {
        const show = password.type === 'password';
        password.type = show ? 'text' : 'password';
        toggle.setAttribute('aria-pressed', String(show));
        toggle.textContent = show ? '隠す' : '表示';
      },
    }, '表示');
    const showLock = (until) => {
      error.replaceChildren(
        `パスワードを何度も間違えたため、このユーザーID のログインを止めています。あと${Math.ceil((until - Date.now()) / 60000)}分で試せます。`,
        // モックだけ：15分待たずに確かめられるように
        h('button', { type: 'button', class: 'link-button mock-only', onClick: () => { Store.clearFailures(username.value); error.textContent = ''; } }, '（モック）制限を解く'));
    };
    const submit = (e) => {
      e.preventDefault();
      const r = Store.login(username.value, password.value);
      if (r.ok) {
        location.hash = next && next.startsWith('#/') ? next : '#/';
        return;
      }
      // どちらが違うかは教えない（AC-F02-2）
      if (r.error === 'locked') showLock(r.until);
      else error.textContent = 'ユーザーID かパスワードが違います';
      password.setAttribute('aria-describedby', 'login-error');
    };
    const demo = Store.data.users.filter((u) => !u.deletedAt).slice(0, 4);
    return h('main', { class: 'auth' },
      h('div', { class: 'auth-card' },
        h('h1', {}, 'ログイン'),
        h('form', { onSubmit: submit, novalidate: true },
          h('label', { for: 'username' }, 'ユーザーID'), username,
          h('div', { class: 'label-row' }, h('label', { for: 'password' }, 'パスワード'), toggle), password,
          error,
          h('button', { class: 'button button-primary button-wide', type: 'submit' }, 'ログイン')),
        h('p', {}, 'はじめての方は ', h('a', { href: `#/signup${next ? `?next=${encodeURIComponent(next)}` : ''}` }, '新規登録')),
        h('div', { class: 'demo' },
          h('p', { class: 'muted' }, 'モックだけ：デモの人（パスワードはすべて password123）'),
          h('div', { class: 'demo-users' }, demo.map((u) => h('button', {
            type: 'button',
            class: 'button',
            onClick: () => { username.value = u.username; password.value = DEMO_PASSWORD; username.focus(); },
          }, `${u.displayName}（${u.username}）`))))));
  }

  // ---- S-10 ワークスペースなしの案内 ----

  function noWorkspace() {
    return h('main', { class: 'auth' },
      h('div', { class: 'auth-card' },
        h('h1', {}, 'ワークスペースがありません'),
        h('p', {}, '招待リンクをもらったら、開くと参加できます。'),
        h('button', { class: 'button button-primary', onClick: () => Dialogs.createWorkspace() }, 'ワークスペースを作る'),
        h('p', {}, h('button', { class: 'link-button', onClick: () => { Store.logout(); location.hash = '#/login'; } }, 'ログアウト'))));
  }

  // ---- S-90 見つからない ----

  function notFound() {
    return h('main', { class: 'auth' },
      h('div', { class: 'auth-card' },
        h('h1', {}, '見つかりません'),
        h('p', {}, '見つかりません。削除されたか、見る権限がない可能性があります。'),
        h('a', { class: 'button', href: '#/' }, 'はじめの画面へ')));
  }

  // ---- 3.1 ワークスペースの枠（S-20〜S-26） ----

  /** 枠を作る。main は本体、thread はスレッド（なければ null） */
  function workspaceFrame({ workspaceId, activeId, main, thread }) {
    const me = Store.me();
    const ws = Store.workspace(workspaceId);
    const side = Store.sidebar(workspaceId, me.id);
    const closeDrawer = () => document.querySelector('.ws')?.classList.remove('drawer-open');

    const item = ({ href, label, icon, active, unread, muted, count, countLabel, key }) =>
      h('li', {},
        h('a', {
          href,
          class: ['side-item', active && 'is-active', unread && 'is-unread', muted && 'is-muted'].filter(Boolean).join(' '),
          'aria-current': active ? 'page' : false,
          onClick: closeDrawer,
          dataset: { key },
        },
        h('span', { class: 'side-icon', 'aria-hidden': 'true' }, icon),
        h('span', { class: 'side-label' }, label, muted ? h('span', { class: 'visually-hidden' }, '（ミュート中）') : null, unread && !count ? h('span', { class: 'visually-hidden' }, '（未読あり）') : null),
        UI.badge(count, countLabel)));

    const switcher = h('button', {
      class: 'ws-switcher',
      'aria-haspopup': 'menu',
      onClick: (e) => openWorkspaceMenu(e.currentTarget, workspaceId),
    }, h('span', { class: 'ws-name' }, ws.name), h('span', { 'aria-hidden': 'true' }, '▾'));

    const sidebar = h('nav', { class: 'sidebar', 'aria-label': 'サイドバー' },
      h('div', { class: 'side-head' }, switcher),
      h('div', { class: 'side-scroll' },
        h('ul', { class: 'side-list' },
          item({ href: `#/w/${workspaceId}/activity`, label: 'メンションと返信', icon: '🔔', active: activeId === 'activity', count: side.activity, countLabel: '未読のメンションと返信', key: 'activity' }),
          item({ href: `#/w/${workspaceId}/members`, label: 'メンバー', icon: '👥', active: activeId === 'members', key: 'members' })),
        h('div', { class: 'side-section' },
          h('h2', {}, 'チャンネル'),
          me.id === ws.ownerId ? h('button', { class: 'icon-button side-add', 'aria-label': 'チャンネルを作る', onClick: () => Dialogs.createChannel(workspaceId) }, '＋') : null),
        h('ul', { class: 'side-list' },
          side.channels.map((c) => item({
            href: `#/w/${workspaceId}/c/${c.id}`,
            label: c.name,
            icon: c.isPrivate ? '🔒' : '#',
            active: activeId === c.id,
            unread: c.hasUnread && !c.isMuted,
            muted: c.isMuted,
            count: c.mentions,
            countLabel: '未読のメンション',
            key: `c${c.id}`,
          })),
          item({ href: `#/w/${workspaceId}/channels`, label: 'チャンネルを探す', icon: '🔍', active: activeId === 'channels', key: 'channels' })),
        h('div', { class: 'side-section' }, h('h2', {}, 'DM')),
        h('ul', { class: 'side-list' },
          side.dms.length
            ? side.dms.map((d) => item({
              href: `#/w/${workspaceId}/d/${d.id}`,
              label: d.name,
              icon: Store.isOnline(d.partner.id) ? '●' : '○',
              active: activeId === d.id,
              unread: d.unread > 0,
              muted: d.isMuted,
              count: d.unread,
              countLabel: '未読',
              key: `d${d.id}`,
            }))
            : h('li', { class: 'side-empty' }, 'メンバー一覧から DM を始められます'))),
      h('div', { class: 'side-foot' },
        h('button', { class: 'me-button', 'aria-haspopup': 'menu', onClick: (e) => openMeMenu(e.currentTarget) },
          UI.avatar(me, { size: 28, online: true }),
          h('span', { class: 'me-name' }, Store.displayName(me)),
          h('span', { 'aria-hidden': 'true' }, '▾'))));

    const root = h('div', { class: `ws ${thread ? 'has-thread' : ''}` },
      sidebar,
      h('div', { class: 'drawer-shade', onClick: closeDrawer }),
      main,
      thread);
    return root;
  }

  /** 本体の見出し。640px 未満ではサイドバーを開くボタンを出す */
  function mainHeader({ title, icon, sub, actions = [], drawer = true }) {
    return h('header', { class: 'main-head' },
      drawer ? h('button', { class: 'icon-button drawer-button', 'aria-label': 'サイドバーを開く', onClick: () => document.querySelector('.ws')?.classList.add('drawer-open') }, '☰') : null,
      h('div', { class: 'main-title' },
        h('h1', {}, icon ? h('span', { class: 'title-icon', 'aria-hidden': 'true' }, icon) : null, title),
        sub ? h('p', { class: 'main-sub' }, sub) : null),
      h('div', { class: 'main-actions' }, actions));
  }

  function openWorkspaceMenu(button, currentId) {
    const me = Store.me();
    let close = () => {};
    const closeMenu = () => close();
    close = UI.dialog({
      title: 'ワークスペース',
      body: h('ul', { class: 'menu-list' },
        Store.workspacesOf(me.id).map((w) => h('li', {},
          h('a', { href: `#/w/${w.id}`, class: w.id === currentId ? 'is-active' : '', onClick: closeMenu },
            w.name,
            Store.workspaceHasUnread(w.id, me.id) ? h('span', { class: 'dot', 'aria-label': '未読あり' }, '●') : null))),
        h('li', {}, h('button', { class: 'link-button', onClick: () => { closeMenu(); Dialogs.createWorkspace(); } }, '＋ ワークスペースを作る')),
        h('li', {}, h('a', { href: `#/w/${currentId}/settings`, onClick: closeMenu }, 'ワークスペースの設定'))),
    });
  }

  function openMeMenu() {
    let close = () => {};
    const closeMenu = () => close();
    close = UI.dialog({
      title: 'メニュー',
      body: h('ul', { class: 'menu-list' },
        h('li', {}, h('a', { href: '#/settings/profile', onClick: closeMenu }, 'プロフィールの設定')),
        h('li', {}, h('a', { href: '#/settings/account', onClick: closeMenu }, 'アカウントの設定')),
        h('li', {}, h('button', { class: 'link-button', onClick: () => { closeMenu(); Store.logout(); location.hash = '#/login'; } }, 'ログアウト'))),
    });
  }

  // ---- S-20 チャンネル・S-21 DM（中身は conversation.js） ----

  const conversationScreen = (args) => Conversation.screen(args);

  return { login, noWorkspace, notFound, workspaceFrame, mainHeader, conversationScreen };
})();
