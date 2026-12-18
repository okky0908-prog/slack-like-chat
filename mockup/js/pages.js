// S-02・S-03・S-22〜S-26・S-30・S-31。docs/screens.md 4章
'use strict';

const Pages = (() => {
  const { h } = UI;
  const nextParam = (next) => (next ? `?next=${encodeURIComponent(next)}` : '');
  const safeNext = (next) => (next && next.startsWith('#/') ? next : '#/');

  /** パスワードの欄と、表示・非表示の切り替え */
  function passwordField({ id, label, autocomplete, hint }) {
    const input = h('input', { type: 'password', autocomplete });
    const toggle = h('button', {
      type: 'button',
      class: 'link-button',
      'aria-pressed': 'false',
      'aria-label': `${label}を表示する`,
      onClick: () => {
        const show = input.type === 'password';
        input.type = show ? 'text' : 'password';
        toggle.setAttribute('aria-pressed', String(show));
        toggle.textContent = show ? '隠す' : '表示';
      },
    }, '表示');
    const f = UI.field({ id, label, input, hint });
    f.querySelector('label').replaceWith(h('div', { class: 'label-row' }, h('label', { for: id }, label), toggle));
    return { field: f, input };
  }

  // ---- S-02 新規登録 ----

  function signup({ next }) {
    const username = h('input', { autocomplete: 'username', maxlength: '30' });
    const pw = passwordField({ id: 'su-password', label: 'パスワード', autocomplete: 'new-password', hint: '8〜72文字。忘れても再設定できないので、控えておいてください' });
    const form = h('form', { novalidate: true },
      UI.field({ id: 'su-username', label: 'ユーザーID', input: username, hint: '4〜20文字の半角英数字と _。あとから変えられません' }),
      pw.field,
      h('button', { class: 'button button-primary button-wide', type: 'submit' }, '登録'));
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const r = Store.signup(username.value, pw.input.value);
      if (!UI.showErrors(form, { 'su-username': r.errors?.username, 'su-password': r.errors?.password }, ['su-username', 'su-password'])) return;
      location.hash = safeNext(next);
    });
    return h('main', { class: 'auth' },
      h('div', { class: 'auth-card' },
        h('h1', {}, '新規登録'),
        form,
        h('p', {}, '登録済みの方は ', h('a', { href: `#/login${nextParam(next)}` }, 'ログイン'))));
  }

  // ---- S-03 招待 ----

  function invite({ token }) {
    const info = Store.inviteInfo(token);
    const me = Store.me();
    if (!info) {
      return h('main', { class: 'auth' }, h('div', { class: 'auth-card' },
        h('h1', {}, '招待'),
        h('p', {}, 'この招待リンクは使えません。新しいリンクを、オーナーに頼んでください。'),
        me ? h('a', { class: 'button', href: '#/' }, 'はじめの画面へ') : h('a', { href: '#/login' }, 'ログイン')));
    }
    const here = `#/invite/${token}`;
    return h('main', { class: 'auth' }, h('div', { class: 'auth-card' },
      h('h1', {}, `${info.workspace.name} への招待`),
      h('p', {}, `メンバー ${info.memberCount}人`),
      me
        ? h('button', {
          class: 'button button-primary button-wide',
          onClick: () => {
            const r = Store.joinByToken(token);
            if (r.ok) location.hash = `#/w/${r.workspaceId}/c/${r.generalId}`;
            else UI.toast('この招待リンクは使えません', { kind: 'error' });
          },
        }, '参加する')
        : h('div', { class: 'stack' },
          h('a', { class: 'button button-primary button-wide', href: `#/login${nextParam(here)}` }, 'ログインして参加'),
          h('a', { class: 'button button-wide', href: `#/signup${nextParam(here)}` }, '登録して参加'))));
  }

  // ---- S-22 チャンネルを探す ----

  function channels({ workspaceId }) {
    const me = Store.me();
    const isOwner = Store.workspace(workspaceId).ownerId === me.id;
    const filter = h('input', { type: 'search', id: 'ch-filter', autocomplete: 'off', placeholder: '名前で絞り込む' });
    const list = h('ul', { class: 'rows', id: 'channel-rows' });
    const draw = () => {
      const q = filter.value.trim().toLowerCase();
      const rows = Store.channelsOf(workspaceId, me.id).filter((c) => c.name.includes(q));
      list.replaceChildren(...(rows.length ? rows.map((c) => h('li', { class: 'row' },
        h('div', { class: 'row-main' },
          c.joined ? h('a', { class: 'row-title', href: `#/w/${workspaceId}/c/${c.conversationId}` }, `${c.isPrivate ? '🔒' : '#'} ${c.name}`)
            : h('span', { class: 'row-title' }, `${c.isPrivate ? '🔒' : '#'} ${c.name}`),
          h('p', { class: 'muted small' }, `${c.memberCount}人${c.description ? `・${c.description}` : ''}`)),
        h('div', { class: 'row-actions' },
          isOwner && !c.isGeneral ? h('button', { class: 'button', 'aria-label': `#${c.name} の詳細`, onClick: () => Dialogs.channelDetail(c.conversationId) }, '詳細') : null,
          c.joined
            ? h('span', { class: 'tag' }, '参加中')
            : h('button', { class: 'button button-primary', 'aria-label': `#${c.name} に参加する`, onClick: () => { Store.joinChannel(c.conversationId); location.hash = `#/w/${workspaceId}/c/${c.conversationId}`; } }, '参加する'))))
        : [h('li', { class: 'empty' }, '見つかりません')]));
    };
    filter.addEventListener('input', draw);
    draw();
    const main = h('section', { class: 'main', 'aria-label': '本体' },
      Screens.mainHeader({
        title: 'チャンネルを探す',
        actions: isOwner ? [h('button', { class: 'button button-primary', onClick: () => Dialogs.createChannel(workspaceId) }, '＋ チャンネルを作る')] : [],
      }),
      h('div', { class: 'page-body', 'data-keep-scroll': 'channels' },
        h('label', { class: 'visually-hidden', for: 'ch-filter' }, 'チャンネルを名前で絞り込む'), filter, list));
    // 描き直しで絞り込みの値が戻ったら、一覧も合わせる
    queueMicrotask(() => { if (filter.isConnected) draw(); });
    return { main, thread: null, title: 'チャンネルを探す' };
  }

  // ---- S-23 メンバー一覧 ----

  function members({ workspaceId }) {
    const me = Store.me();
    const ws = Store.workspace(workspaceId);
    const isOwner = ws.ownerId === me.id;
    const filter = h('input', { type: 'search', id: 'member-filter', autocomplete: 'off', placeholder: '表示名かユーザーIDで絞り込む' });
    const list = h('ul', { class: 'rows', id: 'member-rows' });
    const draw = () => {
      const q = filter.value.trim().toLowerCase();
      const rows = Store.membersOf(workspaceId).filter((u) => u.displayName.toLowerCase().includes(q) || u.username.includes(q));
      list.replaceChildren(...(rows.length ? rows.map((u) => {
        const online = Store.isOnline(u.id);
        return h('li', { class: 'row' },
          h('button', { class: 'row-person', onClick: () => Dialogs.person(u.id, workspaceId) },
            UI.avatar(u, { size: 36, online }),
            h('span', { class: 'row-main' },
              h('span', { class: 'row-title' }, Store.displayName(u), ' ', h('span', { class: 'muted' }, `@${u.username}`),
                h('span', { class: 'visually-hidden' }, online ? '（オンライン）' : '（オフライン）')),
              h('span', { class: 'muted small' }, [u.id === ws.ownerId ? 'オーナー' : 'メンバー', u.statusText].filter(Boolean).join('・')))),
          isOwner && u.id !== me.id ? h('button', {
            class: 'button',
            'aria-label': `${Store.displayName(u)}さんをキック`,
            onClick: () => UI.confirm({
              title: `${Store.displayName(u)}さんをキックする`,
              message: 'すぐにこのワークスペースを見られなくなります。今の招待リンクも使えなくなります（まだ参加していない人に渡したリンクも含みます）。投稿は残ります。',
              okLabel: 'キックする',
              onOk: () => Store.kick(workspaceId, u.id),
            }),
          }, 'キック') : null);
      }) : [h('li', { class: 'empty' }, '見つかりません')]));
    };
    filter.addEventListener('input', draw);
    draw();
    queueMicrotask(() => { if (filter.isConnected) draw(); });
    const main = h('section', { class: 'main', 'aria-label': '本体' },
      Screens.mainHeader({ title: 'メンバー', sub: `${Store.membersOf(workspaceId).length}人` }),
      h('div', { class: 'page-body', 'data-keep-scroll': 'members' },
        h('label', { class: 'visually-hidden', for: 'member-filter' }, 'メンバーを絞り込む'), filter, list));
    return { main, thread: null, title: 'メンバー' };
  }

  // ---- S-24 メンションと返信 ----

  const PAGE = 20;
  const shown = { activity: PAGE, search: PAGE };

  function placeOf(workspaceId, post) {
    const ch = Store.channel(post.conversationId);
    const kind = ch ? 'c' : 'd';
    const name = ch ? `#${ch.name}` : `DM（${Store.displayName(Store.dmPartner(post.conversationId, Store.meId()))}）`;
    const href = post.parentId
      ? `#/w/${workspaceId}/${kind}/${post.conversationId}?thread=${post.parentId}&post=${post.id}`
      : `#/w/${workspaceId}/${kind}/${post.conversationId}?post=${post.id}`;
    return { name, href };
  }

  function activity({ workspaceId }) {
    const items = Store.activityList(workspaceId, Store.meId());
    const list = items.slice(0, shown.activity);
    const main = h('section', { class: 'main', 'aria-label': '本体' },
      Screens.mainHeader({ title: 'メンションと返信' }),
      h('div', { class: 'page-body', 'data-keep-scroll': 'activity' },
        items.length ? h('ul', { class: 'rows' }, list.map((a) => {
          const place = placeOf(workspaceId, a.post);
          const author = Store.user(a.post.authorId);
          return h('li', { class: `row ${a.readAt ? '' : 'is-unread'}` },
            h('a', { class: 'row-link', href: place.href },
              UI.avatar(author),
              h('span', { class: 'row-main' },
                h('span', { class: 'row-title' },
                  a.readAt ? null : h('span', { class: 'unread-dot', 'aria-hidden': 'true' }, '●'),
                  h('span', { class: 'visually-hidden' }, a.readAt ? '' : '未読：'),
                  `${a.kind === 'mention' ? 'メンション' : '返信'}・${place.name}・${Store.displayName(author)}`),
                h('span', { class: 'snippet' }, a.post.body.slice(0, 80)),
                h('time', { class: 'muted small', datetime: a.post.createdAt }, `${UI.date(a.post.createdAt)} ${UI.time(a.post.createdAt)}`))));
        })) : h('p', { class: 'empty' }, '自分へのメンションと、参加したスレッドへの返信が、ここに出ます'),
        items.length > list.length ? h('button', { class: 'button more', onClick: () => { shown.activity += PAGE; window.App.render(); } }, 'もっと見る') : null));
    return { main, thread: null, title: 'メンションと返信' };
  }

  // ---- S-25 検索 ----

  function search({ workspaceId, query }) {
    const me = Store.me();
    const cond = {
      q: query.get('q') || '',
      from: Number(query.get('from')) || null,
      in: Number(query.get('in')) || null,
      after: query.get('after') || '',
      before: query.get('before') || '',
    };
    const hasCond = Boolean(cond.q.trim() || cond.from || cond.in || cond.after || cond.before);
    const q = h('input', { type: 'search', id: 'search-q', name: 'q', value: cond.q, maxlength: '100', autocomplete: 'off', placeholder: '本文の言葉' });
    const from = h('select', { id: 'search-from', name: 'from' },
      h('option', { value: '' }, 'だれでも'),
      Store.membersOf(workspaceId).map((u) => h('option', { value: u.id, selected: u.id === cond.from }, Store.displayName(u))));
    const side = Store.sidebar(workspaceId, me.id);
    const where = h('select', { id: 'search-in', name: 'in' },
      h('option', { value: '' }, 'どこでも'),
      side.channels.map((c) => h('option', { value: c.id, selected: c.id === cond.in }, `#${c.name}`)),
      side.dms.map((d) => h('option', { value: d.id, selected: d.id === cond.in }, `DM：${d.name}`)));
    const after = h('input', { type: 'date', id: 'search-after', name: 'after', value: cond.after });
    const before = h('input', { type: 'date', id: 'search-before', name: 'before', value: cond.before });
    const go = (e) => {
      e.preventDefault();
      if ([...q.value].length > 100) { UI.toast('言葉は100文字までです', { kind: 'error' }); return; }
      const params = new URLSearchParams();
      if (q.value.trim()) params.set('q', q.value.trim());
      [['from', from], ['in', where], ['after', after], ['before', before]].forEach(([k, el]) => { if (el.value) params.set(k, el.value); });
      shown.search = PAGE;
      location.hash = `#/w/${workspaceId}/search${params.toString() ? `?${params}` : ''}`;
    };
    const form = h('form', { class: 'search-form', role: 'search', onSubmit: go },
      h('div', { class: 'search-row' },
        h('label', { class: 'visually-hidden', for: 'search-q' }, '探す言葉'), q,
        h('button', { class: 'button button-primary', type: 'submit' }, '検索')),
      h('div', { class: 'search-filters' },
        h('label', { for: 'search-from' }, '投稿した人'), from,
        h('label', { for: 'search-in' }, '場所'), where,
        h('label', { for: 'search-after' }, '日付'), after, h('span', { 'aria-hidden': 'true' }, '〜'),
        h('label', { class: 'visually-hidden', for: 'search-before' }, '日付の終わり'), before,
        hasCond ? h('a', { class: 'link-button', href: `#/w/${workspaceId}/search` }, '条件を消す') : null));

    let results = null;
    if (hasCond) {
      const all = Store.search(workspaceId, cond);
      const terms = cond.q.trim().toLowerCase().split(/\s+/).filter(Boolean);
      results = h('div', { class: 'results' },
        h('p', { class: 'result-count', role: 'status' }, all.length ? `${all.length}件` : '見つかりません。言葉を短くするか、条件を減らしてください'),
        h('ul', { class: 'rows' }, all.slice(0, shown.search).map((p) => {
          const place = placeOf(workspaceId, p);
          return h('li', { class: 'row' },
            h('a', { class: 'row-link', href: place.href },
              h('span', { class: 'row-main' },
                h('span', { class: 'muted small' }, `${place.name}・${Store.displayName(Store.user(p.authorId))}・${UI.date(p.createdAt)} ${UI.time(p.createdAt)}${p.parentId ? '・返信' : ''}`),
                h('span', { class: 'snippet' }, highlight(snippet(p.body, terms), terms)))));
        })),
        all.length > shown.search ? h('button', { class: 'button more', onClick: () => { shown.search += PAGE; window.App.render(); } }, 'もっと見る') : null);
    }
    const main = h('section', { class: 'main', 'aria-label': '本体' },
      Screens.mainHeader({ title: '検索' }),
      h('div', { class: 'page-body', 'data-keep-scroll': 'search' }, form, results || h('p', { class: 'empty' }, '本文の言葉で探せます')));
    return { main, thread: null, title: cond.q ? `「${cond.q}」の検索` : '検索' };
  }

  /** 最初に一致した語のまわりを切り出す */
  function snippet(body, terms) {
    const lower = body.toLowerCase();
    const at = terms.length ? Math.max(0, Math.min(...terms.map((t) => lower.indexOf(t)).filter((i) => i >= 0))) : 0;
    const start = Math.max(0, at - 30);
    return (start > 0 ? '…' : '') + body.slice(start, start + 120) + (body.length > start + 120 ? '…' : '');
  }

  /** 一致した語を <mark> で目立たせる（文字として入れる） */
  function highlight(text, terms) {
    if (!terms.length) return text;
    const lower = text.toLowerCase();
    const out = [];
    let i = 0;
    while (i < text.length) {
      const hit = terms.map((t) => [lower.indexOf(t, i), t]).filter(([at]) => at >= 0).sort((a, b) => a[0] - b[0] || b[1].length - a[1].length)[0];
      if (!hit) break;
      const [at, t] = hit;
      if (at > i) out.push(text.slice(i, at));
      out.push(h('mark', {}, text.slice(at, at + t.length)));
      i = at + t.length;
    }
    out.push(text.slice(i));
    return out;
  }

  // ---- S-26 ワークスペースの設定 ----

  function workspaceSettings({ workspaceId }) {
    const me = Store.me();
    const ws = Store.workspace(workspaceId);
    const isOwner = ws.ownerId === me.id;
    const sections = [];

    // 名前
    if (isOwner) {
      const name = h('input', { value: ws.name, autocomplete: 'off' });
      const form = h('form', { class: 'form', novalidate: true },
        UI.field({ id: 'wss-name', label: 'ワークスペースの名前', input: name, hint: '1〜50文字' }),
        h('div', {}, h('button', { class: 'button button-primary', type: 'submit' }, '保存')));
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        const r = Store.renameWorkspace(workspaceId, name.value);
        if (UI.showErrors(form, { 'wss-name': r.errors?.name }, ['wss-name'])) UI.toast('保存しました');
      });
      sections.push(section('名前', form));
    } else {
      sections.push(section('名前', h('p', {}, ws.name)));
    }

    if (isOwner) {
      // 招待リンク
      const inv = Store.inviteOf(workspaceId);
      const url = inv ? `${location.origin}${location.pathname}#/invite/${inv.token}` : null;
      sections.push(section('招待リンク', inv
        ? [
          h('label', { for: 'invite-url' }, 'リンク（7日間、何人でも使えます）'),
          h('input', { id: 'invite-url', readonly: true, value: url, class: 'wide' }),
          h('p', { class: 'muted small' }, `期限：${UI.fullDate(inv.expiresAt)}`),
          h('div', { class: 'button-row' },
            h('button', { class: 'button button-primary', onClick: () => navigator.clipboard.writeText(url).then(() => UI.toast('リンクをコピーしました'), () => UI.toast('コピーできませんでした。リンクを選んでコピーしてください', { kind: 'error' })) }, 'コピー'),
            h('button', { class: 'button', onClick: () => UI.confirm({ title: '招待リンクを発行し直す', message: '前のリンクは使えなくなります。', okLabel: '発行し直す', danger: false, onOk: () => Store.issueInvite(workspaceId) }) }, '発行し直す'),
            h('button', { class: 'button', onClick: () => UI.confirm({ title: '招待リンクを無効にする', message: '前のリンクは使えなくなります。', okLabel: '無効にする', onOk: () => Store.revokeInvite(workspaceId) }) }, '無効にする')),
        ]
        : [h('p', { class: 'muted' }, '有効な招待リンクはありません'), h('div', {}, h('button', { class: 'button button-primary', onClick: () => Store.issueInvite(workspaceId) }, '発行する'))]));

      // オーナーの譲渡
      const others = Store.membersOf(workspaceId).filter((u) => u.id !== me.id);
      const target = h('select', { id: 'transfer-to', name: 'transfer-to' }, h('option', { value: '' }, '選んでください'), others.map((u) => h('option', { value: u.id }, `${Store.displayName(u)}（@${u.username}）`)));
      sections.push(section('オーナーの譲渡', others.length
        ? [UI.field({ id: 'transfer-to', label: '譲る相手', input: target }),
          h('div', {}, h('button', {
            class: 'button',
            onClick: () => {
              const u = Store.user(Number(target.value));
              if (!u) { UI.showErrors(document, { 'transfer-to': '譲る相手を選んでください' }, ['transfer-to']); return; }
              UI.confirm({ title: `${Store.displayName(u)}さんに譲渡する`, message: 'あなたはメンバーになります。戻すには、相手からの譲渡が要ります。', okLabel: '譲渡する', onOk: () => { Store.transferOwner(workspaceId, u.id); UI.toast(`${Store.displayName(u)}さんがオーナーになりました`); } });
            },
          }, '譲渡する'))]
        : h('p', { class: 'muted' }, 'ほかのメンバーがいません')));
    }

    // 退出
    sections.push(section('退出', isOwner
      ? h('p', {}, 'オーナーは退出できません。先に譲渡するか、削除してください。')
      : h('div', {}, h('button', {
        class: 'button',
        onClick: () => UI.confirm({ title: `${ws.name} から退出する`, message: '見られなくなります。投稿は残ります。招待リンクがあれば、また参加できます。', okLabel: '退出する', onOk: () => { location.hash = '#/'; Store.leaveWorkspace(workspaceId); } }), // 先に移る（「退出させられました」と出さないため）
      }, '退出する'))));

    // 削除
    if (isOwner) {
      const confirmName = h('input', { autocomplete: 'off' });
      const del = h('button', { class: 'button button-danger', disabled: true }, 'ワークスペースを削除する');
      confirmName.addEventListener('input', () => { del.disabled = confirmName.value !== ws.name; });
      del.addEventListener('click', () => {
        if (confirmName.value !== ws.name) return;
        location.hash = '#/'; // 先に移る（「削除されました」を二重に出さないため）
        Store.deleteWorkspace(workspaceId);
        UI.toast(`${ws.name} を削除しました`);
      });
      sections.push(section('削除', [
        h('p', {}, 'チャンネル・DM・投稿・添付がすべて消え、元に戻せません。'),
        UI.field({ id: 'ws-delete-name', label: `確かめのため「${ws.name}」と入力してください`, input: confirmName }),
        h('div', {}, del),
      ], 'danger-zone'));
    }

    const main = h('section', { class: 'main', 'aria-label': '本体' },
      Screens.mainHeader({ title: 'ワークスペースの設定' }),
      h('div', { class: 'page-body settings', 'data-keep-scroll': 'ws-settings' }, sections));
    return { main, thread: null, title: 'ワークスペースの設定' };
  }

  function section(title, body, cls = '') {
    return h('section', { class: `settings-section ${cls}` }, h('h2', {}, title), body);
  }

  // ---- S-30 プロフィールの設定 ----

  let pendingAvatar; // 保存する前に選んだアバター（undefined は変えていない、null は外す）

  function profile() {
    const me = Store.me();
    const avatar = pendingAvatar === undefined ? me.avatarUrl : pendingAvatar;
    const displayName = h('input', { value: me.displayName });
    const statusText = h('input', { value: me.statusText, autocomplete: 'off' });
    const file = h('input', { type: 'file', id: 'avatar-file', accept: 'image/jpeg,image/png,image/webp', class: 'visually-hidden', tabindex: '-1' });
    file.addEventListener('change', () => {
      const f = file.files[0];
      file.value = '';
      if (!f) return;
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(f.type)) { UI.toast('アバターは JPEG・PNG・WebP にしてください', { kind: 'error' }); return; }
      if (f.size > 5 * 1024 * 1024) { UI.toast('アバターは5MB までです', { kind: 'error' }); return; }
      // 中身が画像かを確かめる（拡張子だけを変えたファイルを断る。AC-F03-4）
      const img = new Image();
      img.onload = () => {
        const size = 160;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const s = Math.min(img.width, img.height);
        canvas.getContext('2d').drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, size, size);
        URL.revokeObjectURL(img.src);
        pendingAvatar = canvas.toDataURL('image/jpeg', 0.85);
        window.App.render();
      };
      img.onerror = () => { URL.revokeObjectURL(img.src); UI.toast('画像として読めませんでした', { kind: 'error' }); };
      img.src = URL.createObjectURL(f);
    });
    const form = h('form', { class: 'form', novalidate: true },
      h('div', { class: 'avatar-edit' },
        UI.avatar({ ...me, avatarUrl: avatar }, { size: 72 }),
        h('div', { class: 'button-row' },
          file,
          h('button', { type: 'button', class: 'button', onClick: () => file.click() }, 'アバターを選ぶ'),
          avatar ? h('button', { type: 'button', class: 'button', onClick: () => { pendingAvatar = null; window.App.render(); } }, '外す') : null),
        h('p', { class: 'muted small' }, 'JPEG・PNG・WebP、5MB まで。なければ表示名の1文字目を出します')),
      h('div', { class: 'field' }, h('span', { class: 'label' }, 'ユーザーID'), h('p', {}, `@${me.username}（変えられません）`)),
      UI.field({ id: 'pf-name', label: '表示名', input: displayName, hint: '1〜30文字' }),
      UI.field({ id: 'pf-status', label: 'ステータス', input: statusText, hint: '100文字まで' }),
      h('div', {}, h('button', { class: 'button button-primary', type: 'submit' }, '保存')));
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const r = Store.updateProfile({ displayName: displayName.value, statusText: statusText.value, avatarUrl: avatar });
      if (!UI.showErrors(form, { 'pf-name': r.errors?.displayName, 'pf-status': r.errors?.statusText }, ['pf-name', 'pf-status'])) return;
      pendingAvatar = undefined;
      UI.toast('保存しました');
    });
    return settingsPage('プロフィールの設定', form);
  }

  // ---- S-31 アカウントの設定 ----

  function account() {
    const lockText = (until) => `パスワードを何度も間違えたため、止めています。あと${Math.ceil((until - Date.now()) / 60000)}分で試せます`;

    const current = passwordField({ id: 'ac-current', label: '今のパスワード', autocomplete: 'current-password' });
    const next = passwordField({ id: 'ac-next', label: '新しいパスワード', autocomplete: 'new-password', hint: '8〜72文字' });
    const pwForm = h('form', { class: 'form', novalidate: true }, current.field, next.field, h('div', {}, h('button', { class: 'button button-primary', type: 'submit' }, 'パスワードを変える')));
    pwForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const r = Store.changePassword(current.input.value, next.input.value);
      const errors = {
        'ac-current': r.error === 'wrong' ? '今のパスワードが違います' : r.error === 'locked' ? lockText(r.until) : null,
        'ac-next': r.errors?.next,
      };
      if (!UI.showErrors(pwForm, errors, ['ac-current', 'ac-next'])) return;
      current.input.value = '';
      next.input.value = '';
      UI.toast('パスワードを変えました。ほかのブラウザ（モックではほかのタブ）はログアウトしました');
    });

    const info = Store.withdrawalInfo();
    const wpw = passwordField({ id: 'wd-password', label: '今のパスワード', autocomplete: 'current-password' });
    const wdButton = h('button', { class: 'button button-danger', type: 'submit', disabled: info.owned.length > 0 }, '退会する');
    const wdForm = h('form', { class: 'form', novalidate: true },
      h('p', {}, '投稿・添付・リアクションは残り、名前は「退会したユーザー」になります。プロフィールは消えます。元に戻せません。'),
      info.owned.length ? h('div', { class: 'notice', role: 'note' },
        h('p', {}, 'オーナーのワークスペースがあるため、退会できません。先に譲渡するか、削除してください。'),
        h('ul', {}, info.owned.map((w) => h('li', {}, h('a', { href: `#/w/${w.id}/settings` }, `${w.name} の設定`))))) : null,
      info.lostChannels.length ? h('p', {}, `あなただけが参加しているため、次のプライベートチャンネルも消えます：${info.lostChannels.map((c) => `#${c.name}`).join('、')}`) : null,
      wpw.field,
      h('div', {}, wdButton));
    wdForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const r = Store.withdraw(wpw.input.value);
      if (r.ok) { location.hash = '#/login'; UI.toast('退会しました'); return; }
      UI.showErrors(wdForm, { 'wd-password': r.error === 'wrong' ? 'パスワードが違います' : r.error === 'locked' ? lockText(r.until) : r.error === 'owner' ? 'オーナーのワークスペースがあります' : null }, ['wd-password']);
    });

    return settingsPage('アカウントの設定', [
      section('パスワードの変更', pwForm),
      section('ログアウト', h('div', {}, h('button', { class: 'button', onClick: () => { Store.logout(); location.hash = '#/login'; } }, 'ログアウト'))),
      section('退会', wdForm, 'danger-zone'),
    ]);
  }

  /** ワークスペースの外の設定の画面 */
  function settingsPage(title, body) {
    return h('main', { class: 'settings-page' },
      h('div', { class: 'settings-card' },
        h('p', {}, h('a', { href: '#/' }, '← ワークスペースへ戻る')),
        h('h1', {}, title),
        h('nav', { class: 'tabs', 'aria-label': '設定' },
          h('a', { href: '#/settings/profile', 'aria-current': title === 'プロフィールの設定' ? 'page' : false }, 'プロフィール'),
          h('a', { href: '#/settings/account', 'aria-current': title === 'アカウントの設定' ? 'page' : false }, 'アカウント')),
        body));
  }

  /** 設定の画面を離れたら、保存していないアバターを捨てる */
  function leaveProfile() {
    pendingAvatar = undefined;
  }

  return { signup, invite, channels, members, activity, search, workspaceSettings, profile, account, leaveProfile, passwordField };
})();
