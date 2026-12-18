// 重ねて出すもの（D-01〜D-04・D-08）。D-05 は UI.confirm、D-06・D-07 は conversation.js。docs/screens.md 4章
'use strict';

const Dialogs = (() => {
  const { h } = UI;

  /** 開いている間だけデータの変化を受けて、中身を作り直すダイアログ */
  function liveDialog({ title, build, wide }) {
    const box = h('div', { class: 'live-body' });
    let stop = () => {};
    const close = UI.dialog({ title, body: box, wide, onClose: () => stop() });
    const refresh = () => {
      const mark = box.contains(document.activeElement) ? UI.locate(document.activeElement) : null;
      const next = build(close, refresh);
      if (!next) { close(); return; } // 見られなくなった
      box.replaceChildren(next);
      if (mark) UI.find(mark)?.focus();
    };
    refresh();
    // 最初から見られなければ、閉じたまま変化も受けない
    if (box.isConnected) stop = Store.subscribe(refresh);
    return close;
  }

  const generalId = (workspaceId) => Store.data.channels.find((c) => c.workspaceId === workspaceId && c.isGeneral).conversationId;

  // ---- D-01 ワークスペースを作る ----

  function createWorkspace() {
    const name = h('input', { autocomplete: 'off', maxlength: '60' });
    const form = h('form', { class: 'form', novalidate: true },
      UI.field({ id: 'ws-name', label: '名前', input: name, hint: '1〜50文字。あとから変えられます' }));
    const close = UI.dialog({
      title: 'ワークスペースを作る',
      body: form,
      actions: [
        { label: 'やめる', onClick: (c) => c() },
        { label: '作る', kind: 'primary', onClick: () => form.requestSubmit() },
      ],
    });
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const r = Store.createWorkspace(name.value);
      if (!UI.showErrors(form, { 'ws-name': r.errors?.name }, ['ws-name'])) return;
      close();
      location.hash = `#/w/${r.workspaceId}/c/${r.generalId}`;
    });
  }

  // ---- D-02 チャンネルを作る ----

  function createChannel(workspaceId) {
    const name = h('input', { autocomplete: 'off', maxlength: '60' });
    const description = h('textarea', { rows: '2' });
    const scope = (value, label, text) => h('label', { class: 'choice' },
      h('input', { type: 'radio', name: 'ch-scope', value, checked: value === 'public' }),
      h('span', {}, h('strong', {}, label), h('span', { class: 'muted small' }, text)));
    const form = h('form', { class: 'form', novalidate: true },
      UI.field({ id: 'ch-name', label: '名前', input: name, hint: '1〜50文字。空白と # @ は使えません。英字は小文字になります' }),
      UI.field({ id: 'ch-desc', label: '説明（なくてもよい）', input: description, hint: '250文字まで' }),
      h('fieldset', { class: 'choices' },
        h('legend', {}, '公開の範囲'),
        scope('public', 'パブリック', 'ワークスペースの誰でも見つけて参加できます'),
        scope('private', 'プライベート', '招待された人だけが見られます')));
    const close = UI.dialog({
      title: 'チャンネルを作る',
      body: form,
      actions: [
        { label: 'やめる', onClick: (c) => c() },
        { label: '作る', kind: 'primary', onClick: () => form.requestSubmit() },
      ],
    });
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const r = Store.createChannel(workspaceId, {
        name: name.value,
        description: description.value,
        isPrivate: form.querySelector('input[name="ch-scope"]:checked').value === 'private',
      });
      if (!UI.showErrors(form, { 'ch-name': r.errors?.name, 'ch-desc': r.errors?.description }, ['ch-name', 'ch-desc'])) return;
      close();
      location.hash = `#/w/${workspaceId}/c/${r.id}`;
    });
  }

  // ---- D-03 チャンネルの詳細 ----

  function channelDetail(conversationId) {
    let editing = false;
    liveDialog({
      title: 'チャンネルの詳細',
      build: (close, refresh) => {
        const ch = Store.channel(conversationId);
        const me = Store.me();
        if (!ch || !Store.isWorkspaceMember(ch.workspaceId, me.id)) return null;
        const isOwner = Store.workspace(ch.workspaceId).ownerId === me.id;
        const joined = Boolean(Store.membership(conversationId, me.id));
        if (!joined && (!isOwner || ch.isPrivate)) return null;
        const members = Store.conversationMembersOf(conversationId);
        const m = Store.membership(conversationId, me.id);

        // 概要
        const overview = editing
          ? editForm(ch, () => { editing = false; refresh(); })
          : h('section', { class: 'detail-section' },
            h('h3', {}, '概要'),
            h('p', { class: 'detail-name' }, `${ch.isPrivate ? '🔒' : '#'} ${ch.name}`),
            h('p', { class: ch.description ? '' : 'muted' }, ch.description || '説明はありません'),
            isOwner ? h('button', { class: 'button', onClick: () => { editing = true; refresh(); document.getElementById('ed-desc')?.focus(); } }, '編集') : null);

        // 参加者（参加していないパブリックを S-22 から開いたときは出さない）
        const people = joined ? h('section', { class: 'detail-section' },
          h('h3', {}, `参加者 ${members.length}人`),
          ch.isPrivate ? h('button', { class: 'button', onClick: () => invitePeople(conversationId) }, '＋ 招待する') : null,
          h('ul', { class: 'people' }, members.map((u) => h('li', {},
            UI.avatar(u, { size: 28 }),
            h('span', { class: 'people-name' }, Store.displayName(u), u.id === me.id ? h('span', { class: 'muted' }, '（自分）') : null),
            isOwner && !ch.isGeneral && u.id !== me.id
              ? h('button', { class: 'link-button', onClick: () => UI.confirm({ title: `${Store.displayName(u)}さんを外す`, message: 'すぐにこのチャンネルを見られなくなります。パブリックなら、また参加できます。', okLabel: '外す', onOk: () => Store.removeMember(conversationId, u.id) }) }, '外す')
              : null)))) : null;

        // 設定
        const lastOne = ch.isPrivate && members.length === 1;
        const settings = h('section', { class: 'detail-section' },
          h('h3', {}, '設定'),
          joined ? h('label', { class: 'switch' },
            h('input', { type: 'checkbox', checked: m.isMuted, onChange: (e) => Store.setMuted(conversationId, e.target.checked) }),
            ' ミュート（未読でも太字にしません。メンションと返信は知らせます）') : null,
          joined && !ch.isGeneral ? h('button', {
            class: 'button',
            onClick: () => UI.confirm({
              title: `#${ch.name} から退出する`,
              message: lastOne ? 'あなたは最後の1人です。退出すると、このチャンネルと投稿・添付がすべて削除され、元に戻せません。' : ch.isPrivate ? '招待されるまで、また参加できません。' : 'また参加できます。',
              okLabel: lastOne ? '退出して削除する' : '退出する',
              onOk: () => { close(); location.hash = `#/w/${ch.workspaceId}/c/${generalId(ch.workspaceId)}`; Store.leaveChannel(conversationId); }, // 先に移る（「外されました」と出さないため）
            }),
          }, '退出する') : null,
          isOwner && joined && !ch.isGeneral ? h('button', {
            class: 'button',
            onClick: () => UI.confirm({
              title: ch.isPrivate ? 'パブリックにする' : 'プライベートにする',
              message: ch.isPrivate ? '過去の投稿と添付も、参加した人が見られるようになります。' : '参加していない人には見えなくなり、参加できなくなります。',
              okLabel: ch.isPrivate ? 'パブリックにする' : 'プライベートにする',
              danger: false,
              onOk: () => Store.setPrivate(conversationId, !ch.isPrivate),
            }),
          }, ch.isPrivate ? 'パブリックにする' : 'プライベートにする') : null,
          isOwner && !ch.isGeneral ? h('button', {
            class: 'button button-danger-outline',
            onClick: () => UI.confirm({
              title: `#${ch.name} を削除する`,
              message: '投稿と添付がすべて消え、元に戻せません。',
              okLabel: '削除する',
              onOk: () => { close(); if (location.hash.includes(`/c/${conversationId}`)) location.hash = `#/w/${ch.workspaceId}/c/${generalId(ch.workspaceId)}`; Store.deleteChannel(conversationId); UI.toast(`#${ch.name} を削除しました`); },
            }),
          }, 'チャンネルを削除する') : null,
          ch.isGeneral ? h('p', { class: 'muted small' }, '#general は全員が入るチャンネルです。説明だけを変えられます') : null);
        return h('div', { class: 'detail' }, overview, people, settings);
      },
    });
  }

  function editForm(ch, done) {
    const name = h('input', { autocomplete: 'off', value: ch.name, disabled: ch.isGeneral });
    const description = h('textarea', { rows: '2' }, ch.description);
    const form = h('form', { class: 'form detail-section', novalidate: true },
      h('h3', {}, '概要の編集'),
      UI.field({ id: 'ed-name', label: '名前', input: name, hint: ch.isGeneral ? '#general の名前は変えられません' : '1〜50文字。空白と # @ は使えません' }),
      UI.field({ id: 'ed-desc', label: '説明', input: description, hint: '250文字まで' }),
      h('div', { class: 'edit-actions' },
        h('button', { type: 'button', class: 'button', onClick: done }, 'やめる'),
        h('button', { type: 'submit', class: 'button button-primary' }, '保存')));
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const r = Store.editChannel(ch.conversationId, { name: name.value, description: description.value });
      if (!UI.showErrors(form, { 'ed-name': r.errors?.name, 'ed-desc': r.errors?.description }, ['ed-name', 'ed-desc'])) return;
      done();
    });
    return form;
  }

  // ---- D-04 人を招待する ----

  function invitePeople(conversationId) {
    const ch = Store.channel(conversationId);
    const inChannel = new Set(Store.conversationMembersOf(conversationId).map((u) => u.id));
    const candidates = Store.membersOf(ch.workspaceId).filter((u) => !inChannel.has(u.id));
    const filter = h('input', { type: 'search', autocomplete: 'off', placeholder: '名前かユーザーID' });
    const list = h('ul', { class: 'people pick-list' });
    const draw = () => {
      const q = filter.value.trim().toLowerCase();
      const shown = candidates.filter((u) => u.displayName.toLowerCase().includes(q) || u.username.includes(q));
      list.replaceChildren(...(shown.length ? shown.map((u) => h('li', {},
        h('label', { class: 'pick' },
          h('input', { type: 'checkbox', value: String(u.id), name: 'invite-user' }),
          UI.avatar(u, { size: 28 }),
          h('span', {}, Store.displayName(u), ' ', h('span', { class: 'muted' }, `@${u.username}`)))))
        : [h('li', { class: 'muted' }, candidates.length ? '見つかりません' : '招待できるメンバーはいません')]));
    };
    filter.addEventListener('input', () => {
      const checked = new Set([...list.querySelectorAll('input:checked')].map((x) => x.value));
      draw();
      list.querySelectorAll('input').forEach((x) => { x.checked = checked.has(x.value); });
    });
    draw();
    UI.dialog({
      title: `#${ch.name} に招待する`,
      body: [UI.field({ id: 'invite-filter', label: '絞り込む', input: filter }), list, h('p', { class: 'muted small' }, '招待した人は、過去の投稿も読めるようになります。')],
      actions: [
        { label: 'やめる', onClick: (c) => c() },
        {
          label: '招待する',
          kind: 'primary',
          onClick: (c) => {
            const ids = [...list.querySelectorAll('input:checked')].map((x) => Number(x.value));
            if (!ids.length) { UI.toast('招待する人を選んでください', { kind: 'error' }); return; }
            c();
            Store.addMembers(conversationId, ids);
          },
        },
      ],
    });
  }

  // ---- D-08 人の紹介 ----

  function person(userId, workspaceId) {
    const u = Store.user(userId);
    const me = Store.me();
    if (!u || u.deletedAt) {
      UI.dialog({ title: '人の紹介', body: h('p', {}, '退会したユーザー') });
      return;
    }
    const online = Store.isOnline(u.id);
    let close = () => {};
    close = UI.dialog({
      title: '人の紹介',
      body: h('div', { class: 'person' },
        UI.avatar(u, { size: 72, online }),
        h('div', {},
          h('p', { class: 'person-name' }, Store.displayName(u)),
          h('p', { class: 'muted' }, `@${u.username}`),
          h('p', {}, online ? '● オンライン' : '○ オフライン'),
          u.statusText ? h('p', {}, u.statusText) : null)),
      actions: [
        u.id === me.id
          ? { label: 'プロフィールを編集', kind: 'primary', onClick: (c) => { c(); location.hash = '#/settings/profile'; } }
          : Store.isWorkspaceMember(workspaceId, u.id)
            ? { label: 'メッセージを送る', kind: 'primary', onClick: (c) => { c(); location.hash = `#/w/${workspaceId}/d/${Store.openDm(workspaceId, u.id)}`; } }
            : null,
      ].filter(Boolean),
    });
    return close;
  }

  return { createWorkspace, createChannel, channelDetail, invitePeople, person };
})();
