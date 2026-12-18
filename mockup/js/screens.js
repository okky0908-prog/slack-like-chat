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
    const submit = (e) => {
      e.preventDefault();
      if (Store.login(username.value.trim(), password.value)) {
        location.hash = next && next.startsWith('#/') ? next : '#/';
      } else {
        error.textContent = 'ユーザーID かパスワードが違います';
        password.setAttribute('aria-describedby', 'login-error');
      }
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
        h('button', { class: 'button button-primary', onClick: () => UI.toast('ワークスペースを作る（D-01）は3本目の PR で作ります') }, 'ワークスペースを作る'),
        h('p', {}, h('button', { class: 'link-button', onClick: () => { Store.logout(); location.hash = '#/login'; } }, 'ログアウト'))));
  }

  // ---- S-90 見つからない ----

  function notFound() {
    return h('main', { class: 'auth' },
      h('div', { class: 'auth-card' },
        h('h1', {}, '見つかりません'),
        h('p', {}, 'URL が間違っているか、見る権限がありません。'),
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
          me.id === ws.ownerId ? h('button', { class: 'icon-button side-add', 'aria-label': 'チャンネルを作る', onClick: () => UI.toast('チャンネルを作る（D-02）は3本目の PR で作ります') }, '＋') : null),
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
        h('li', {}, h('button', { class: 'link-button', onClick: () => UI.toast('ワークスペースを作る（D-01）は3本目の PR で作ります') }, '＋ ワークスペースを作る')),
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

  // ---- S-20 チャンネル・S-21 DM（枠だけ。中身は2本目の PR） ----

  function conversationScreen({ workspaceId, conversationId, query }) {
    const me = Store.me();
    const ch = Store.channel(conversationId);
    const members = Store.data.conversationMembers.filter((m) => m.conversationId === conversationId).length;
    const header = ch
      ? mainHeader({
        title: ch.name,
        icon: ch.isPrivate ? '🔒' : '#',
        sub: ch.description || null,
        actions: [
          h('button', { class: 'button', 'aria-label': `参加者 ${members}人` }, `👥 ${members}`),
          h('a', { class: 'icon-button', href: `#/w/${workspaceId}/search`, 'aria-label': '検索' }, '🔍'),
        ],
      })
      : mainHeader({
        title: Store.conversationName(conversationId, me.id),
        icon: Store.isOnline(Store.dmPartner(conversationId, me.id).id) ? '●' : '○',
        actions: [h('a', { class: 'icon-button', href: `#/w/${workspaceId}/search`, 'aria-label': '検索' }, '🔍')],
      });
    const posts = Store.rootPosts(conversationId);
    const main = h('section', { class: 'main', 'aria-label': '本体' },
      header,
      h('div', { class: 'timeline placeholder' },
        h('p', {}, `投稿 ${posts.length}件（一覧と入力欄は2本目の PR で作ります）`),
        posts.filter((p) => p.replyCount > 0).map((p) => h('a', { href: `#/w/${workspaceId}/${ch ? 'c' : 'd'}/${conversationId}?thread=${p.id}` }, `スレッドを開く：${p.body.slice(0, 20)}…`))));
    const rootId = Number(query.get('thread'));
    const thread = rootId ? threadPane({ workspaceId, conversationId, rootId }) : null;
    return { main, thread, title: ch ? `#${ch.name}` : Store.conversationName(conversationId, me.id) };
  }

  function threadPane({ workspaceId, conversationId, rootId }) {
    const root = Store.data.posts.find((p) => p.id === rootId && p.conversationId === conversationId);
    if (!root) return null;
    const base = `#/w/${workspaceId}/${Store.channel(conversationId) ? 'c' : 'd'}/${conversationId}`;
    return h('aside', { class: 'thread', 'aria-label': 'スレッド' },
      h('header', { class: 'thread-head' },
        h('h2', {}, 'スレッド'),
        h('a', { class: 'icon-button', href: base, 'aria-label': 'スレッドを閉じる' }, '✕')),
      h('div', { class: 'thread-body placeholder' }, h('p', {}, `返信 ${root.replyCount}件（中身は2本目の PR で作ります）`)));
  }

  /** まだ作っていない画面の置き場所 */
  function later({ title, pr, bare = false }) {
    return { main: h('section', { class: 'main', 'aria-label': '本体' }, mainHeader({ title, drawer: !bare }), h('div', { class: 'placeholder' }, h('p', {}, `${pr}本目の PR で作ります`))), thread: null, title };
  }

  return { login, noWorkspace, notFound, workspaceFrame, mainHeader, conversationScreen, later };
})();
