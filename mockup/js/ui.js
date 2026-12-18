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
      name.slice(0, 1),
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
  function dialog({ title, body, actions = [], onClose }) {
    const opener = document.activeElement;
    const titleId = `dialog-title-${Date.now()}`;
    const close = () => {
      backdrop.remove();
      document.removeEventListener('keydown', onKey);
      if (opener && opener.isConnected) opener.focus();
      onClose?.();
    };
    const onKey = (e) => {
      if (e.key === 'Escape') close();
      if (e.key === 'Tab') trapFocus(e, panel);
    };
    const panel = h(
      'div',
      { class: 'dialog', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': titleId },
      h('div', { class: 'dialog-head' }, h('h2', { id: titleId }, title), h('button', { class: 'icon-button', 'aria-label': '閉じる', onClick: close }, '✕')),
      h('div', { class: 'dialog-body' }, body),
      actions.length ? h('div', { class: 'dialog-actions' }, actions.map((a) => h('button', { class: a.kind ? `button button-${a.kind}` : 'button', onClick: () => a.onClick(close) }, a.label))) : null,
    );
    const backdrop = h('div', { class: 'backdrop', onMousedown: (e) => e.target === backdrop && close() }, panel);
    document.body.append(backdrop);
    document.addEventListener('keydown', onKey);
    (panel.querySelector('input, textarea, select, .dialog-body button') || panel.querySelector('button')).focus();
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

  /** 確認（D-05） */
  function confirm({ title, message, okLabel, danger = true, onOk }) {
    dialog({
      title,
      body: h('p', {}, message),
      actions: [
        { label: 'やめる', onClick: (close) => close() },
        { label: okLabel, kind: danger ? 'danger' : 'primary', onClick: (close) => { close(); onOk(); } },
      ],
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

  return { h, append, time, date, fullDate, sameDay, count, avatar, badge, toast, dialog, confirm, focusHeading };
})();
