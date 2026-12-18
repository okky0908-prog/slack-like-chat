// 共通部品。要素はすべて textContent で組み立て、HTML として読まない（本文に <script> を書いても実行されない）。
'use strict';

const UI = (() => {
  /** 要素を作る。attrs の on〜 はイベント、class は className、それ以外は属性 */
  function h(tag, attrs = {}, ...children) {
    const el = document.createElement(tag);
    for (const [key, value] of Object.entries(attrs || {})) {
      if (value === false || value === null || value === undefined) continue;
      if (key.startsWith('on') && typeof value === 'function') el.addEventListener(key.slice(2).toLowerCase(), value);
      else if (key === 'class') el.className = value;
      else if (key === 'dataset') Object.assign(el.dataset, value);
      else el.setAttribute(key, value === true ? '' : String(value));
    }
    append(el, children);
    return el;
  }

  function append(el, children) {
    for (const child of children.flat(Infinity)) {
      if (child === null || child === undefined || child === false) continue;
      el.append(child instanceof Node ? child : document.createTextNode(String(child)));
    }
    return el;
  }

  // ---- 表示の形 ----

  const timeFmt = new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', hour: '2-digit', minute: '2-digit' });
  const dateFmt = new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', month: 'long', day: 'numeric', weekday: 'short' });
  const fullFmt = new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', dateStyle: 'long', timeStyle: 'short' });
  const dayKey = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Tokyo' });

  const time = (iso) => timeFmt.format(new Date(iso));
  const date = (iso) => dateFmt.format(new Date(iso));
  const fullDate = (iso) => fullFmt.format(new Date(iso));
  const sameDay = (a, b) => dayKey.format(new Date(a)) === dayKey.format(new Date(b));
  const count = (n) => (n > 99 ? '99+' : String(n));

  /** アバター。online を渡すと、右下に ● か ○ を付ける（色だけに頼らず形でも分かる） */
  function avatar(user, { size = 36, online } = {}) {
    const name = Store.displayName(user);
    const el = h(
      'span',
      { class: 'avatar', style: `--size:${size}px;--color:${user.deletedAt ? '#6b7280' : user.avatarColor}`, 'aria-hidden': 'true' },
      user.avatarUrl && !user.deletedAt ? h('img', { src: user.avatarUrl, alt: '' }) : name.slice(0, 1),
    );
    if (online !== undefined) {
      el.append(h('span', { class: `presence ${online ? 'is-online' : ''}` }, online ? '●' : '○'));
    }
    return el;
  }

  function badge(n, label) {
    if (!n) return null;
    return h('span', { class: 'badge', 'aria-label': `${label} ${n}件` }, count(n));
  }

  // ---- 帯のお知らせ（画面の下） ----

  function toast(message, { kind = 'info' } = {}) {
    const region = document.getElementById('toasts');
    const el = h('div', { class: `toast toast-${kind}`, role: kind === 'error' ? 'alert' : 'status' }, message);
    region.append(el);
    setTimeout(() => el.remove(), 5000);
  }

  // ---- 重ねて出すもの（D-xx） ----

  /** 開くと中へ、閉じると元のボタンへフォーカスを戻す。Esc で閉じる */
  function dialog({ title, body, actions = [], onClose, initialFocus, wide = false }) {
    const opener = document.activeElement;
    const openerMark = locate(opener);
    const titleId = `dialog-title-${Date.now()}`;
    const close = () => {
      backdrop.remove();
      document.removeEventListener('keydown', onKey);
      // 開いている間に描き直されていたら、同じボタンを探し直して戻す
      const back = opener && opener.isConnected ? opener : find(openerMark);
      // 元のボタンが消えた（キックした行など）ときは、画面の見出しへ
      if (back) back.focus();
      else focusHeading(document.getElementById('app'));
      onClose?.();
    };
    const onKey = (e) => {
      // 重ねて開いているときは、一番上のものだけが受ける
      if (backdrop !== [...document.querySelectorAll('.backdrop')].pop()) return;
      if (e.key === 'Escape') close();
      if (e.key === 'Tab') trapFocus(e, panel);
    };
    const panel = h(
      'div',
      { class: `dialog ${wide ? 'dialog-wide' : ''}`, role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': titleId },
      h('div', { class: 'dialog-head' }, h('h2', { id: titleId }, title), h('button', { class: 'icon-button', 'aria-label': '閉じる', onClick: close }, '✕')),
      h('div', { class: 'dialog-body' }, body),
      actions.length ? h('div', { class: 'dialog-actions' }, actions.map((a, i) => h('button', { class: a.kind ? `button button-${a.kind}` : 'button', 'data-action': String(i), onClick: () => a.onClick(close) }, a.label))) : null,
    );
    const backdrop = h('div', { class: 'backdrop', onMousedown: (e) => e.target === backdrop && close() }, panel);
    document.body.append(backdrop);
    document.addEventListener('keydown', onKey);
    // 初めのフォーカス：指定があればその操作（D-05 は「やめる」）、なければ最初の入力欄かボタン
    const first = typeof initialFocus === 'number' ? panel.querySelector(`[data-action="${initialFocus}"]`) : null;
    (first || panel.querySelector('input, textarea, select, .dialog-body button') || panel.querySelector('button')).focus();
    return close;
  }

  function trapFocus(e, container) {
    const items = [...container.querySelectorAll('button, [href], input, textarea, select, [tabindex]:not([tabindex="-1"])')].filter((x) => !x.disabled);
    if (!items.length) return;
    const first = items[0];
    const last = items[items.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      last.focus();
      e.preventDefault();
    } else if (!e.shiftKey && document.activeElement === last) {
      first.focus();
      e.preventDefault();
    }
  }

  // ---- 描き直しをまたいで、同じ要素を探し直す ----

  /** 要素の目印：id のある一番近い祖先と、その中での種類・名前・何番目か */
  function locate(el) {
    if (!el || el === document.body) return null;
    if (el.id) return { id: el.id };
    const box = el.parentElement?.closest('[id]');
    if (!box) return null;
    const label = el.getAttribute('aria-label') || el.textContent;
    const same = [...box.querySelectorAll(el.tagName)].filter((x) => (x.getAttribute('aria-label') || x.textContent) === label);
    return { within: box.id, tag: el.tagName, label, index: same.indexOf(el) };
  }

  function find(mark) {
    if (!mark) return null;
    if (mark.id) return document.getElementById(mark.id);
    const box = document.getElementById(mark.within);
    if (!box) return null;
    const same = [...box.querySelectorAll(mark.tag)].filter((x) => (x.getAttribute('aria-label') || x.textContent) === mark.label);
    return same[mark.index] || same[0] || null;
  }

  // ---- 入力の項目 ----

  /** ラベル・入力欄・補足・誤りの文をまとめる。誤りは showErrors で入れる */
  function field({ id, label, input, hint }) {
    input.id = id;
    const described = [hint ? `${id}-hint` : null, `${id}-error`].filter(Boolean).join(' ');
    input.setAttribute('aria-describedby', described);
    return h('div', { class: 'field' },
      h('label', { for: id }, label),
      input,
      hint ? h('p', { class: 'field-hint', id: `${id}-hint` }, hint) : null,
      h('p', { class: 'field-error', id: `${id}-error` }));
  }

  /** 項目ごとの誤りを出す（3.4：入力は消さない）。最初の誤りの項目へフォーカスを移す */
  function showErrors(root, errors, ids) {
    let first = null;
    ids.forEach((id) => {
      const input = root.querySelector(`#${id}`);
      const out = root.querySelector(`#${id}-error`);
      const message = errors[id] || '';
      if (out) out.textContent = message;
      if (input) {
        if (message) input.setAttribute('aria-invalid', 'true');
        else input.removeAttribute('aria-invalid');
        if (message && !first) first = input;
      }
    });
    first?.focus();
    return !first;
  }

  /** 確認（D-05） */
  function confirm({ title, message, okLabel, danger = true, onOk }) {
    dialog({
      title,
      body: h('p', {}, message),
      actions: [
        { label: 'やめる', onClick: (close) => close() },
        { label: okLabel, kind: danger ? 'danger' : 'primary', onClick: (close) => { close(); onOk(); } },
      ],
      initialFocus: 0, // 取り消せない操作なので、Enter を続けて押しても実行しないように「やめる」に置く
    });
  }

  /** 画面を移ったら、タブの題名を変え、見出しへフォーカスを移す */
  function focusHeading(root) {
    const heading = root.querySelector('h1');
    if (heading) {
      heading.setAttribute('tabindex', '-1');
      heading.focus({ preventScroll: true });
    }
  }

  return { h, append, locate, find, field, showErrors, time, date, fullDate, sameDay, count, avatar, badge, toast, dialog, confirm, focusHeading };
})();
