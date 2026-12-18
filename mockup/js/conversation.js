// S-20 チャンネル・S-21 DM（投稿の一覧・投稿・スレッド・入力欄）。docs/screens.md 3.2〜3.3・4章
'use strict';

const Conversation = (() => {
  const { h } = UI;
  const MAX_BODY = 4000;
  const MAX_FILES = 4;
  const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'];
  const VIDEO_TYPES = ['video/mp4', 'video/webm'];
  const MB = 1024 * 1024;

  // ---- このタブだけの画面の状態（描き直しても残す） ----
  const view = {
    open: null, // { conversationId, openedReadSeq, manualUnread, atBottom, seenSeq, scrolled, highlight }
    threadAtBottom: true,
    pending: new Map(), // 場所 → 送信中・失敗の投稿
    uploads: new Map(), // 場所 → 送る前の添付
    editing: null, // 編集中の投稿の ID
    picker: null, // リアクションの候補を開いている投稿の ID
    suggest: null, // { place, query, index }
    timer: null,
  };
  const placeKey = (conversationId, rootId) => `${conversationId}:${rootId || 0}`;
  const draftKey = (place) => `chat-mock-draft-${Store.meId()}-${place}`;
  const rerender = () => window.App.render();

  // ---- 画面 ----

  function screen({ workspaceId, conversationId, query }) {
    const me = Store.me();
    const conv = Store.conversation(conversationId);
    const ch = Store.channel(conversationId);
    if (!view.open || view.open.conversationId !== conversationId) {
      const m = Store.membership(conversationId, me.id);
      view.open = { conversationId, openedReadSeq: m.readSeq, manualUnread: false, atBottom: true, seenSeq: conv.lastSeq, scrolled: false, highlight: Number(query.get('post')) || null };
      view.editing = null;
      view.picker = null;
    }
    const ws = Store.workspace(workspaceId);
    const ctx = {
      me,
      workspaceId,
      conversationId,
      isDm: !ch,
      isOwner: ws.ownerId === me.id,
      base: `#/w/${workspaceId}/${ch ? 'c' : 'd'}/${conversationId}`,
      mentionable: (username) => Store.conversationMembersOf(conversationId).find((u) => u.username === username),
      meId: me.id,
    };
    const header = ch ? channelHeader(ch, ctx) : dmHeader(ctx);
    const partner = ch ? null : Store.dmPartner(conversationId, me.id);
    const cannotWrite = partner && !Store.isWorkspaceMember(workspaceId, partner.id)
      ? `${Store.displayName(partner)}さんはこのワークスペースにいないため、送れません`
      : null;
    const main = h('section', { class: 'main', 'aria-label': '本体' },
      header,
      timeline(ctx),
      typingLine(conversationId, null, me.id),
      composer({ ctx, rootId: null, cannotWrite, label: ch ? `#${ch.name} へのメッセージ` : `${Store.displayName(partner)}さんへのメッセージ` }));
    const rootId = Number(query.get('thread'));
    const thread = rootId ? threadPane(ctx, rootId) : null;
    return { main, thread, title: ch ? `#${ch.name}` : Store.displayName(partner) };
  }

  function channelHeader(ch, ctx) {
    const count = Store.conversationMembersOf(ctx.conversationId).length;
    return Screens.mainHeader({
      title: ch.name,
      icon: ch.isPrivate ? '🔒' : '#',
      sub: ch.description || null,
      actions: [
        h('button', { class: 'button', 'aria-label': `参加者 ${count}人`, onClick: () => Dialogs.channelDetail(ctx.conversationId) }, `👥 ${count}`),
        h('a', { class: 'icon-button', href: `#/w/${ctx.workspaceId}/search`, 'aria-label': '検索' }, '🔍'),
      ],
    });
  }

  function dmHeader(ctx) {
    const partner = Store.dmPartner(ctx.conversationId, ctx.me.id);
    const online = Store.isOnline(partner.id);
    return h('header', { class: 'main-head' },
      h('button', { class: 'icon-button drawer-button', 'aria-label': 'サイドバーを開く', onClick: () => document.querySelector('.ws')?.classList.add('drawer-open') }, '☰'),
      h('button', { class: 'dm-title', onClick: () => Dialogs.person(partner.id, ctx.workspaceId) },
        UI.avatar(partner, { size: 32, online: partner.deletedAt ? undefined : online }),
        h('span', { class: 'main-title' },
          h('h1', {}, Store.displayName(partner), h('span', { class: 'visually-hidden' }, online ? '（オンライン）' : '（オフライン）')),
          partner.statusText && !partner.deletedAt ? h('span', { class: 'main-sub' }, partner.statusText) : null)),
      h('div', { class: 'main-actions' }, h('a', { class: 'icon-button', href: `#/w/${ctx.workspaceId}/search`, 'aria-label': '検索' }, '🔍')));
  }

  // ---- 投稿の一覧 ----

  function timeline(ctx) {
    const posts = Store.rootPosts(ctx.conversationId);
    const ch = Store.channel(ctx.conversationId);
    const rows = [];
    rows.push(h('div', { class: 'intro' },
      ch
        ? [h('p', { class: 'intro-title' }, `${ch.isPrivate ? '🔒' : '#'} ${ch.name}`), h('p', {}, `#${ch.name} はここが始まりです。${ch.description}`)]
        : [h('p', { class: 'intro-title' }, Store.displayName(Store.dmPartner(ctx.conversationId, ctx.me.id))), h('p', {}, 'この DM はここが始まりです。')]));
    let prev = null;
    let unreadShown = false;
    posts.forEach((p) => {
      if (!prev || !UI.sameDay(prev.createdAt, p.createdAt)) rows.push(h('div', { class: 'date-line', role: 'separator' }, h('span', {}, UI.date(p.createdAt))));
      // 自分の投稿は送ると既読が進むので、ふだん線は他人の投稿の前に出る。「ここから未読にする」では選んだ投稿の前に出す
      if (!unreadShown && p.seq > view.open.openedReadSeq && (view.open.manualUnread || p.authorId !== ctx.me.id) && !p.deletedAt) {
        rows.push(h('div', { class: 'unread-line', role: 'separator', id: 'unread-line' }, h('span', {}, 'ここから未読')));
        unreadShown = true;
      }
      rows.push(postView(p, ctx, { inThread: false }));
      prev = p;
    });
    pendingOf(placeKey(ctx.conversationId, null)).forEach((p) => rows.push(pendingView(p, ctx)));
    const last = posts.length ? posts[posts.length - 1].seq : 0;
    const hasNew = !view.open.atBottom && posts.some((p) => p.seq > view.open.seenSeq && p.authorId !== ctx.me.id);
    const list = h('div', { class: 'timeline', id: 'timeline', role: 'log', 'aria-label': 'メッセージ', 'aria-live': 'polite', tabindex: '0', onScroll: (e) => onTimelineScroll(e.currentTarget, ctx, last), onClick: (e) => onMentionClick(e, ctx) }, rows);
    return h('div', { class: 'timeline-wrap' },
      list,
      hasNew ? h('button', { class: 'new-posts', onClick: () => { const t = document.getElementById('timeline'); t.scrollTop = t.scrollHeight; } }, '↓ 新しい投稿') : null);
  }

  function onTimelineScroll(el, ctx, lastSeq) {
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
    const changed = atBottom !== view.open.atBottom;
    view.open.atBottom = atBottom;
    if (atBottom) {
      view.open.seenSeq = Math.max(view.open.seenSeq, lastSeq);
      maybeMarkRead(ctx.conversationId);
    }
    if (changed) rerender();
  }

  /** 画面を前に出していて、最新まで表示しているときに既読にする（F-52）。「ここから未読にする」のあとは開き直すまでしない */
  function maybeMarkRead(conversationId) {
    if (document.visibilityState !== 'visible' || !view.open || view.open.manualUnread || !view.open.atBottom) return;
    Store.markRead(conversationId, Store.conversation(conversationId).lastSeq);
  }

  /** 本文のメンションを押したら、人の紹介（D-08）を開く */
  function onMentionClick(e, ctx) {
    const b = e.target.closest('.mention[data-user-id]');
    if (b) Dialogs.person(Number(b.dataset.userId), ctx.workspaceId);
  }

  // ---- 投稿 ----

  function postView(p, ctx, { inThread }) {
    const author = Store.user(p.authorId);
    const mine = p.authorId === ctx.me.id;
    const deleted = Boolean(p.deletedAt);
    const editing = view.editing === p.id;
    const canDelete = !deleted && (mine || (!ctx.isDm && ctx.isOwner));
    const startEdit = () => { view.editing = p.id; rerender(); document.getElementById(`edit-${p.id}`)?.focus(); };
    const togglePicker = () => { view.picker = view.picker === p.id ? null : p.id; rerender(); };
    // 操作の一覧。ホバーできる端末では帯に、触れる端末では「…」の中に出す
    // 画面設計 3.2 の表。消えた投稿は、スレッドを開くことだけできる（返信が残っているとき）
    const ops = [
      !deleted && { icon: '😀', label: 'リアクションを付ける', run: togglePicker, expanded: view.picker === p.id },
      !inThread && (!deleted || p.replyCount > 0) && { icon: '💬', label: 'スレッドを開く', href: `${ctx.base}?thread=${p.id}` },
      !inThread && !deleted && { icon: '◉', label: 'ここから未読にする', run: () => markUnread(p, ctx) },
      mine && !deleted && { icon: '✎', label: '編集', run: startEdit },
      canDelete && { icon: '🗑', label: '削除', run: () => confirmDelete(p) },
    ].filter(Boolean);
    const actions = ops.map((o) => (o.href
      ? h('a', { class: 'icon-button', href: o.href, 'aria-label': o.label }, o.icon)
      : h('button', { class: 'icon-button', 'aria-label': o.label, 'aria-expanded': o.expanded === undefined ? false : String(o.expanded), onClick: o.run }, o.icon)));
    if (ops.length) actions.push(h('button', { class: 'icon-button post-more', 'aria-label': '投稿の操作', 'aria-haspopup': 'dialog', onClick: () => openOps(ops) }, '…'));
    const body = deleted
      ? h('p', { class: 'deleted' }, 'この投稿は削除されました')
      : editing ? editBox(p) : Markdown.render(p.body, ctx);
    return h('article', {
      class: ['post', view.open.highlight === p.id && 'is-highlight', ctx.me && Store.data.postMentions.some((m) => m.postId === p.id && m.userId === ctx.me.id) && 'is-mention'].filter(Boolean).join(' '),
      id: `post-${p.id}`,
      'aria-label': `${Store.displayName(author)} ${UI.time(p.createdAt)}`,
    },
    h('div', { class: 'post-avatar' }, deleted ? h('span', { class: 'avatar avatar-empty', style: '--size:36px', 'aria-hidden': 'true' }) : UI.avatar(author)),
    h('div', { class: 'post-main' },
      deleted ? null : h('div', { class: 'post-head' },
        h('button', { class: 'author', onClick: () => Dialogs.person(author.id, ctx.workspaceId) }, Store.displayName(author)),
        h('time', { datetime: p.createdAt, title: UI.fullDate(p.createdAt) }, UI.time(p.createdAt)),
        p.editedAt ? h('span', { class: 'muted small' }, '（編集済み）') : null),
      body,
      deleted ? null : attachmentsView(p.attachments || []),
      deleted ? null : reactionsView(p, ctx),
      !inThread && p.replyCount > 0 ? h('a', { class: 'reply-link', href: `${ctx.base}?thread=${p.id}` }, `返信 ${p.replyCount}件`, h('span', { class: 'muted' }, `・最後の返信 ${UI.time(p.lastReplyAt)}`)) : null,
      mine && !deleted ? readReceipt(p, ctx) : null),
    actions.some(Boolean) ? h('div', { class: 'post-actions', role: 'toolbar', 'aria-label': '投稿の操作' }, actions) : null);
  }

  function attachmentsView(list) {
    if (!list.length) return null;
    return h('div', { class: 'attachments' }, list.map((a) => (a.kind === 'image'
      ? h('button', { class: 'attachment-image', 'aria-label': `${a.name} を大きく見る`, onClick: () => openImage(a) }, h('img', { src: a.url, alt: a.name }))
      : h('div', { class: 'attachment-video' },
        a.url ? h('video', { src: a.url, controls: true, preload: 'metadata' }) : h('div', { class: 'video-placeholder', 'aria-hidden': 'true' }, '▶'),
        h('span', {}, `${a.name}（${formatSize(a.byteSize)}）`)))));
  }

  /** 触れる端末の「…」：操作の一覧を重ねて出す */
  function openOps(ops) {
    let close = () => {};
    close = UI.dialog({
      title: '投稿の操作',
      body: h('ul', { class: 'menu-list' }, ops.map((o) => h('li', {},
        o.href
          ? h('a', { href: o.href, onClick: () => close() }, `${o.icon} ${o.label}`)
          : h('button', { class: 'link-button', onClick: () => { close(); o.run(); } }, `${o.icon} ${o.label}`)))),
    });
  }

  /** D-06 画像を大きく見る */
  function openImage(a) {
    UI.dialog({ title: a.name, body: h('img', { class: 'image-full', src: a.url, alt: a.name }), wide: true });
  }

  function reactionsView(p, ctx) {
    const groups = Store.reactionsOf(p.id);
    const picker = view.picker === p.id
      ? h('div', { class: 'reaction-picker', role: 'group', 'aria-label': 'リアクションを選ぶ' },
        REACTIONS.map((e) => h('button', { class: 'icon-button', 'aria-label': `${e} を付ける・外す`, onClick: () => { view.picker = null; Store.toggleReaction(p.id, e); } }, e)))
      : null;
    if (!groups.length && !picker) return null;
    return h('div', { class: 'reactions' },
      groups.map((g) => {
        const mine = g.users.some((u) => u.id === ctx.me.id);
        return h('button', {
          class: `reaction ${mine ? 'is-mine' : ''}`,
          'aria-pressed': String(mine),
          'aria-label': `${g.emoji} ${g.users.length}人${mine ? '（自分も付けた）' : ''}`,
          title: g.users.map((u) => Store.displayName(u)).join('、'),
          onClick: () => Store.toggleReaction(p.id, g.emoji),
        }, g.emoji, ' ', String(g.users.length));
      }),
      groups.length ? h('button', { class: 'link-button small', onClick: () => openPeople('リアクションした人', groups.map((g) => [g.emoji, g.users])) }, '付けた人') : null,
      picker);
  }

  /** 自分の投稿にだけ出す（F-62）。DM は「既読」、チャンネルとスレッドは「既読 N」 */
  function readReceipt(p, ctx) {
    const readers = Store.readers(p);
    if (!readers.length) return null;
    if (ctx.isDm && !p.parentId) return h('p', { class: 'read-receipt' }, '既読');
    return h('button', { class: 'read-receipt link-button', onClick: () => openPeople('既読の人', [['', readers]]) }, `既読 ${readers.length}`);
  }

  /** D-07 人の一覧 */
  function openPeople(title, groups) {
    UI.dialog({
      title,
      body: groups.map(([label, users]) => h('section', { class: 'people-group' },
        label ? h('h3', {}, `${label} ${users.length}人`) : null,
        h('ul', { class: 'people' }, users.map((u) => h('li', {}, UI.avatar(u, { size: 28 }), Store.displayName(u)))))),
    });
  }

  function markUnread(p, ctx) {
    // 描き直しの前に、線の位置を変えておく（markUnreadFrom の保存で描き直すため）
    const before = { manualUnread: view.open.manualUnread, openedReadSeq: view.open.openedReadSeq };
    view.open.manualUnread = true;
    view.open.openedReadSeq = p.seq - 1;
    try {
      Store.markUnreadFrom(ctx.conversationId, p.seq);
    } catch (e) {
      Object.assign(view.open, before); // 失敗したら線の位置を戻す
      throw e;
    }
    UI.toast('ここから未読にしました。開き直すまで既読にしません');
  }

  function confirmDelete(p) {
    UI.confirm({
      title: '投稿を削除する',
      message: p.replyCount > 0 ? '元に戻せません。返信は残り、「この投稿は削除されました」と出ます。' : '元に戻せません。',
      okLabel: '削除する',
      onOk: () => Store.deletePost(p.id),
    });
  }

  function editBox(p) {
    const save = () => {
      const value = document.getElementById(`edit-${p.id}`).value;
      if (!value.trim() || [...value].length > MAX_BODY) return;
      Store.editPost(p.id, value); // 失敗したら、入力を残したまま編集を続ける
      view.editing = null;
      rerender();
    };
    const cancel = () => { view.editing = null; rerender(); };
    return h('div', { class: 'edit-box' },
      h('label', { class: 'visually-hidden', for: `edit-${p.id}` }, '投稿を編集'),
      h('textarea', {
        id: `edit-${p.id}`,
        rows: '3',
        onKeydown: (e) => {
          if (e.key === 'Escape') cancel();
          if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); save(); }
        },
      }, p.body),
      h('div', { class: 'edit-actions' },
        h('button', { class: 'button', onClick: cancel }, 'やめる'),
        h('button', { class: 'button button-primary', onClick: save }, '保存')));
  }

  // ---- 送信中・失敗の投稿（3.2） ----

  const pendingOf = (place) => view.pending.get(place) || [];
  /** 送り終えていない添付：進み具合が100%未満か、画像の縮小が終わっていない */
  const notReady = (u) => u.progress < 100 || (u.kind === 'image' && !u.url);

  function pendingView(p, ctx) {
    const me = ctx.me;
    return h('article', { class: `post is-${p.status}`, 'aria-label': p.status === 'failed' ? '送信できなかった投稿' : '送信中の投稿' },
      h('div', { class: 'post-avatar' }, UI.avatar(me)),
      h('div', { class: 'post-main' },
        h('div', { class: 'post-head' }, h('span', { class: 'author' }, Store.displayName(me)), h('span', { class: 'muted small' }, p.status === 'failed' ? '' : '送信中…')),
        Markdown.render(p.body, ctx),
        attachmentsView(p.attachments),
        p.status === 'failed'
          ? h('p', { class: 'send-failed', role: 'alert' }, '⚠ 送信できませんでした ',
            h('button', { class: 'link-button', onClick: () => send(p.place, p) }, '送り直す'), ' ',
            h('button', { class: 'link-button', onClick: () => { removePending(p); rerender(); } }, '取り消す'))
          : null));
  }

  function removePending(p) {
    view.pending.set(p.place, pendingOf(p.place).filter((x) => x.clientPostId !== p.clientPostId));
  }

  /** 送る。通信が切れていたら失敗にし、送り直せるようにする（N-62）。同じ clientPostId なら二重にならない */
  function send(place, retry) {
    const [conversationId, rootId] = place.split(':').map(Number);
    const item = retry || {
      place,
      clientPostId: crypto.randomUUID(),
      body: document.getElementById(`composer-${place}`).value,
      attachments: (view.uploads.get(place) || []).map((u) => ({ kind: u.kind, name: u.name, byteSize: u.size, url: u.url })),
    };
    if (!retry) {
      view.pending.set(place, [...pendingOf(place), item]);
      view.uploads.delete(place);
      localStorage.removeItem(draftKey(place));
      const box = document.getElementById(`composer-${place}`);
      box.value = '';
    }
    item.status = 'sending';
    rerender();
    scrollToBottom(rootId ? 'thread-list' : 'timeline');
    setTimeout(() => {
      if (window.MockState.offline) {
        item.status = 'failed';
        rerender();
        return;
      }
      try {
        Store.addPost({ conversationId, parentId: rootId || null, body: item.body, attachments: item.attachments, clientPostId: item.clientPostId });
      } catch {
        // モックだけ：localStorage（約5MB）に入りきらない
        item.status = 'failed';
        UI.toast('モックの保存場所がいっぱいです。添付を減らすか、初期データに戻してください', { kind: 'error' });
        rerender();
        return;
      }
      removePending(item);
      scrollToBottom(rootId ? 'thread-list' : 'timeline');
    }, 400);
  }

  function scrollToBottom(id) {
    requestAnimationFrame(() => {
      const el = document.getElementById(id);
      if (el) el.scrollTop = el.scrollHeight;
    });
  }

  // ---- 入力中（F-61） ----

  function typingLine(conversationId, rootId, meId) {
    const users = Store.typingUsers(conversationId, rootId, meId);
    let text = '';
    if (users.length === 1) text = `${Store.displayName(users[0])}さんが入力中`;
    else if (users.length === 2) text = `${Store.displayName(users[0])}さんと${Store.displayName(users[1])}さんが入力中`;
    else if (users.length >= 3) text = '3人以上が入力中';
    // 数が多いので読み上げない（3.6）
    return h('div', { class: 'typing', 'aria-hidden': 'true' }, text);
  }

  // ---- 入力欄（3.3） ----

  function composer({ ctx, rootId, cannotWrite, label }) {
    if (cannotWrite) return h('div', { class: 'composer composer-disabled' }, h('p', {}, cannotWrite));
    const place = placeKey(ctx.conversationId, rootId);
    const id = `composer-${place}`;
    const uploads = view.uploads.get(place) || [];
    const fileInput = h('input', { type: 'file', id: `file-${place}`, multiple: true, accept: [...IMAGE_TYPES, ...VIDEO_TYPES].join(','), class: 'visually-hidden', tabindex: '-1', onChange: (e) => { addFiles(place, [...e.target.files]); e.target.value = ''; } });
    const textarea = h('textarea', {
      id,
      rows: '1',
      'aria-label': label,
      placeholder: label,
      'aria-autocomplete': 'list',
      'aria-controls': `suggest-${place}`,
      onInput: (e) => {
        localStorage.setItem(draftKey(place), e.target.value);
        autosize(e.target);
        updateSuggest(place, e.target, ctx);
        updateCounter(place);
        Store.setTyping(ctx.conversationId, rootId);
      },
      onKeydown: (e) => onComposerKey(e, place, ctx),
      onPaste: (e) => {
        const files = [...(e.clipboardData?.files || [])];
        if (files.length) { e.preventDefault(); addFiles(place, files); }
      },
    });
    textarea.value = localStorage.getItem(draftKey(place)) || '';
    const uploading = uploads.some(notReady);
    return h('div', {
      class: 'composer',
      onDragover: (e) => e.preventDefault(),
      onDrop: (e) => { e.preventDefault(); addFiles(place, [...e.dataTransfer.files]); },
    },
    suggestList(place, ctx),
    uploads.length ? h('ul', { class: 'uploads', 'aria-label': '送る前の添付' }, uploads.map((u) => h('li', { class: 'upload' },
      u.kind === 'image' && u.url ? h('img', { src: u.url, alt: '' }) : h('span', { class: 'upload-icon', 'aria-hidden': 'true' }, '🎞'),
      h('span', { class: 'upload-name' }, u.name),
      h('progress', { max: '100', value: String(u.progress), 'aria-label': `${u.name} の送信` }),
      h('button', { class: 'icon-button', 'aria-label': `${u.name} を取り消す`, onClick: () => { view.uploads.set(place, uploads.filter((x) => x !== u)); rerender(); } }, '✕')))) : null,
    h('div', { class: 'composer-row' },
      fileInput,
      h('button', { class: 'icon-button', 'aria-label': 'ファイルを添付', onClick: () => document.getElementById(`file-${place}`).click() }, '📎'),
      textarea,
      h('button', {
        class: 'button button-primary send-button',
        id: `send-${place}`,
        onClick: () => trySend(place),
        disabled: uploading,
      }, '送信')),
    h('p', { class: 'counter', id: `counter-${place}`, 'aria-live': 'polite' }),
    uploading ? h('p', { class: 'muted small' }, '添付を送り終えるまで、送信できません') : null);
  }

  function trySend(place) {
    const box = document.getElementById(`composer-${place}`);
    const uploads = view.uploads.get(place) || [];
    const len = [...box.value].length;
    if (uploads.some(notReady)) return;
    if (len > MAX_BODY) { UI.toast(`本文は ${MAX_BODY} 文字までです`, { kind: 'error' }); return; }
    if (!box.value.trim() && !uploads.length) return; // 空白だけは送らない（添付があれば本文はなくてよい）
    view.suggest = null;
    send(place);
  }

  function onComposerKey(e, place, ctx) {
    const s = view.suggest && view.suggest.place === place ? view.suggest : null;
    if (s && s.items.length) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        s.index = (s.index + (e.key === 'ArrowDown' ? 1 : s.items.length - 1)) % s.items.length;
        refreshSuggest(place, ctx);
        return;
      }
      if ((e.key === 'Enter' || e.key === 'Tab') && !e.isComposing) {
        e.preventDefault();
        pickSuggest(place, s.items[s.index], ctx);
        return;
      }
      if (e.key === 'Escape') { view.suggest = null; refreshSuggest(place, ctx); return; }
    }
    // Enter で送る。Shift + Enter と、日本語の変換を決める Enter では送らない
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229) {
      e.preventDefault();
      trySend(place);
    }
  }

  function updateCounter(place) {
    const box = document.getElementById(`composer-${place}`);
    const el = document.getElementById(`counter-${place}`);
    if (!box || !el) return;
    const rest = MAX_BODY - [...box.value].length;
    el.textContent = rest < 200 ? (rest >= 0 ? `残り ${rest} 文字` : `${-rest} 文字多すぎます`) : '';
    el.classList.toggle('is-over', rest < 0);
  }

  function autosize(el) {
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
  }

  // `@` の候補（F-37）
  function updateSuggest(place, el, ctx) {
    const before = el.value.slice(0, el.selectionStart);
    const m = before.match(/(^|[^A-Za-z0-9])@([A-Za-z0-9_]*)$/);
    if (!m) {
      if (view.suggest?.place === place) { view.suggest = null; refreshSuggest(place, ctx); }
      return;
    }
    const q = m[2].toLowerCase();
    const items = Store.conversationMembersOf(ctx.conversationId)
      .filter((u) => u.id !== ctx.me.id && (u.username.startsWith(q) || u.displayName.includes(m[2])))
      .slice(0, 6);
    view.suggest = { place, query: m[2], index: 0, items };
    refreshSuggest(place, ctx);
  }

  function suggestList(place, ctx) {
    const s = view.suggest && view.suggest.place === place ? view.suggest : null;
    const box = h('ul', { class: 'suggest', id: `suggest-${place}`, role: 'listbox', 'aria-label': 'メンションの候補', hidden: !s || !s.items.length });
    if (s) {
      s.items.forEach((u, i) => box.append(h('li', {
        role: 'option',
        id: `suggest-${place}-${i}`,
        'aria-selected': String(i === s.index),
        class: i === s.index ? 'is-active' : '',
        onMousedown: (e) => { e.preventDefault(); pickSuggest(place, u, ctx); },
      }, UI.avatar(u, { size: 24 }), h('span', {}, Store.displayName(u)), h('span', { class: 'muted' }, `@${u.username}`))));
    }
    return box;
  }

  function refreshSuggest(place, ctx) {
    const old = document.getElementById(`suggest-${place}`);
    if (old) old.replaceWith(suggestList(place, ctx));
    const box = document.getElementById(`composer-${place}`);
    const s = view.suggest && view.suggest.place === place ? view.suggest : null;
    if (box) {
      if (s && s.items.length) box.setAttribute('aria-activedescendant', `suggest-${place}-${s.index}`);
      else box.removeAttribute('aria-activedescendant');
    }
  }

  function pickSuggest(place, user, ctx) {
    const box = document.getElementById(`composer-${place}`);
    const pos = box.selectionStart;
    const before = box.value.slice(0, pos).replace(/@([A-Za-z0-9_]*)$/, `@${user.username} `);
    box.value = before + box.value.slice(pos);
    box.setSelectionRange(before.length, before.length);
    localStorage.setItem(draftKey(place), box.value);
    view.suggest = null;
    refreshSuggest(place, ctx);
    box.focus();
  }

  // 添付（F-35）。モックでは画像を縮小して持ち、動画は名前と大きさだけ持つ
  function addFiles(place, files) {
    const list = view.uploads.get(place) || [];
    for (const f of files) {
      const kind = IMAGE_TYPES.includes(f.type) ? 'image' : VIDEO_TYPES.includes(f.type) ? 'video' : null;
      if (!kind) { UI.toast(`${f.name}：送れる形式は JPEG・PNG・GIF・WebP・MP4・WebM です`, { kind: 'error' }); continue; }
      if (list.length >= MAX_FILES) { UI.toast(`1つの投稿に添付できるのは ${MAX_FILES} 件までです`, { kind: 'error' }); break; }
      const limit = kind === 'image' ? 10 * MB : 100 * MB;
      if (f.size > limit) { UI.toast(`${f.name}：${kind === 'image' ? '画像は10MB' : '動画は100MB'} までです`, { kind: 'error' }); continue; }
      const u = { name: f.name, kind, size: f.size, progress: 0, url: null };
      list.push(u);
      if (kind === 'image') {
        shrink(f).then((url) => {
          if (url) {
            u.url = url;
          } else {
            // 画像として読めない（壊れている）ときは、送らずに外す
            view.uploads.set(place, (view.uploads.get(place) || []).filter((x) => x !== u));
            UI.toast(`${f.name}：画像として読めませんでした`, { kind: 'error' });
          }
          rerender();
        });
      }
      const tick = setInterval(() => {
        if (!(view.uploads.get(place) || []).includes(u)) { clearInterval(tick); return; }
        u.progress = Math.min(100, u.progress + 20);
        if (u.progress >= 100) clearInterval(tick);
        rerender();
      }, 200);
    }
    view.uploads.set(place, list);
    rerender();
  }

  function shrink(file) {
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, 800 / Math.max(img.width, img.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
        URL.revokeObjectURL(img.src);
        resolve(canvas.toDataURL('image/jpeg', 0.8));
      };
      img.onerror = () => {
        URL.revokeObjectURL(img.src);
        resolve(null);
      };
      img.src = URL.createObjectURL(file);
    });
  }

  function formatSize(bytes) {
    return bytes >= MB ? `${(bytes / MB).toFixed(1)}MB` : `${Math.ceil(bytes / 1024)}KB`;
  }

  // ---- スレッド ----

  function threadPane(ctx, rootId) {
    const root = Store.data.posts.find((p) => p.id === rootId && p.conversationId === ctx.conversationId && !p.parentId);
    if (!root || (root.deletedAt && root.replyCount === 0)) return null;
    const list = Store.replies(rootId);
    const tm = Store.data.threadMembers.find((t) => t.rootPostId === rootId && t.userId === ctx.me.id);
    const readUpTo = tm ? tm.readSeq : root.seq;
    const rows = [];
    let unreadShown = false;
    list.forEach((p) => {
      if (!unreadShown && p.seq > readUpTo && p.authorId !== ctx.me.id) {
        rows.push(h('div', { class: 'unread-line', role: 'separator' }, h('span', {}, 'ここから未読')));
        unreadShown = true;
      }
      rows.push(postView(p, ctx, { inThread: true }));
    });
    pendingOf(placeKey(ctx.conversationId, rootId)).forEach((p) => rows.push(pendingView(p, ctx)));
    return h('aside', { class: 'thread', 'aria-label': 'スレッド' },
      h('header', { class: 'thread-head' },
        h('h2', {}, 'スレッド'),
        h('a', { class: 'icon-button', href: ctx.base, 'aria-label': 'スレッドを閉じる' }, '✕')),
      h('div', { class: 'thread-list', id: 'thread-list', role: 'log', 'aria-label': '返信', tabindex: '0', onClick: (e) => onMentionClick(e, ctx) },
        postView(root, ctx, { inThread: true }),
        h('div', { class: 'reply-count', role: 'separator' }, h('span', {}, `返信 ${list.length}件`)),
        rows),
      typingLine(ctx.conversationId, rootId, ctx.me.id),
      composer({ ctx, rootId, cannotWrite: root.deletedAt ? '元の投稿が削除されたため、返信できません' : null, label: '返信' }));
  }

  // ---- 描き直しの前後（main.js から呼ぶ） ----

  function snapshot() {
    const t = document.getElementById('timeline');
    const th = document.getElementById('thread-list');
    return {
      top: t ? t.scrollTop : null,
      atBottom: t ? t.scrollHeight - t.scrollTop - t.clientHeight < 40 : true,
      threadTop: th ? th.scrollTop : null,
      threadAtBottom: th ? th.scrollHeight - th.scrollTop - th.clientHeight < 40 : true,
    };
  }

  function restore(snap, samePath) {
    // 読み込み中・取得の失敗で一覧がまだないときは、既読にもしない
    if (!view.open || !document.getElementById('timeline')) return;
    const t = document.getElementById('timeline');
    document.querySelectorAll('.composer textarea').forEach((el) => { autosize(el); updateCounter(el.id.replace('composer-', '')); });
    if (t) {
      if (!view.open.scrolled) {
        // 開いたとき：?post= ならその投稿、未読があれば区切り線、なければ最新の位置
        view.open.scrolled = true;
        const target = view.open.highlight ? document.getElementById(`post-${view.open.highlight}`) : document.getElementById('unread-line');
        if (target) target.scrollIntoView({ block: view.open.highlight ? 'center' : 'start' });
        else t.scrollTop = t.scrollHeight;
        if (view.open.highlight) {
          const open = view.open;
          setTimeout(() => { if (view.open === open) { open.highlight = null; rerender(); } }, 2500);
        }
      } else if (snap.top !== null) {
        // 下まで見ていれば付いていき、上を見ていれば位置を変えない
        t.scrollTop = snap.atBottom ? t.scrollHeight : snap.top;
      }
      view.open.atBottom = t.scrollHeight - t.scrollTop - t.clientHeight < 40;
      if (view.open.atBottom) {
        const posts = Store.rootPosts(view.open.conversationId);
        view.open.seenSeq = posts.length ? posts[posts.length - 1].seq : 0;
      }
    }
    const th = document.getElementById('thread-list');
    if (th) {
      th.scrollTop = !samePath || snap.threadAtBottom || snap.threadTop === null ? th.scrollHeight : snap.threadTop;
      const rootId = Number(new URLSearchParams(location.hash.split('?')[1] || '').get('thread'));
      if (rootId && document.visibilityState === 'visible') setTimeout(() => Store.markThreadRead(rootId), 0);
    }
    // 遅れて動くので、その間に会話の画面を離れていたら何もしない
    const open = view.open;
    setTimeout(() => { if (view.open === open) maybeMarkRead(open.conversationId); }, 0);
    // 入力中の表示を5秒で消すために、表示がある間は1秒ごとに描き直す
    clearTimeout(view.timer);
    if (document.querySelector('.typing:not(:empty)')) view.timer = setTimeout(rerender, 1000);
  }

  /** 会話の画面から離れたら、開いたときの状態を捨てる（区切り線は開き直すと動く） */
  function leave() {
    view.open = null;
    view.suggest = null;
  }

  document.addEventListener('visibilitychange', () => {
    if (view.open) maybeMarkRead(view.open.conversationId);
  });

  return { screen, snapshot, restore, leave };
})();
