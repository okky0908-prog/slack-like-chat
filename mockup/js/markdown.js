// マークダウンの表示（F-34）。HTML として読まず、要素を組み立てる。
// - HTML は文字として出す。画像の記法はリンクにする。リンクは http・https だけ
// - メンション（F-37）：参加者の @ユーザーID だけを @表示名 にする。直前が半角英数字のものと、コードの中はしない
'use strict';

const Markdown = (() => {
  const { h } = UI;

  function safeUrl(url) {
    try {
      const u = new URL(url);
      return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : null;
    } catch {
      return null;
    }
  }

  function link(text, url) {
    const href = safeUrl(url);
    if (!href) return document.createTextNode(text);
    return h('a', { href, target: '_blank', rel: 'noopener noreferrer' }, text);
  }

  /**
   * 行の中の記法。ctx.mentionable(username) が参加者を返せばメンションにする
   */
  function inline(text, ctx) {
    const out = [];
    let i = 0;
    let plain = '';
    const flush = () => {
      if (plain) out.push(...mentions(plain, ctx));
      plain = '';
    };
    const rules = [
      // コード（中は記法もメンションも読まない）
      [/^`([^`]+)`/, (m) => h('code', {}, m[1])],
      // 画像の記法はリンクにする（外のサーバーに、見たことを知られないため）
      [/^!\[([^\]]*)\]\(([^)\s]+)\)/, (m) => link(`画像：${m[1] || m[2]}`, m[2])],
      [/^\[([^\]]+)\]\(([^)\s]+)\)/, (m) => link(m[1], m[2])],
      [/^\*\*([^*]+)\*\*/, (m) => h('strong', {}, inline(m[1], ctx))],
      [/^~~([^~]+)~~/, (m) => h('del', {}, inline(m[1], ctx))],
      [/^\*([^*\s][^*]*)\*/, (m) => h('em', {}, inline(m[1], ctx))],
      [/^_([^_\s][^_]*)_/, (m) => h('em', {}, inline(m[1], ctx))],
      [/^https?:\/\/[^\s<>()]+/, (m) => link(m[0], m[0])],
    ];
    outer: while (i < text.length) {
      const rest = text.slice(i);
      // 直前が英数字のときは、記法として読まない（例：snake_case_name）
      const prevWord = i > 0 && /[A-Za-z0-9]/.test(text[i - 1]);
      for (const [re, make] of rules) {
        if (prevWord && (re.source.startsWith('^_') || re.source.startsWith('^\\*'))) continue;
        const m = rest.match(re);
        if (m) {
          flush();
          out.push(make(m));
          i += m[0].length;
          continue outer;
        }
      }
      plain += text[i];
      i += 1;
    }
    flush();
    return out;
  }

  /** 文字の中の @ユーザーID を、参加者ならメンションにする */
  function mentions(text, ctx) {
    const out = [];
    const re = /@([A-Za-z0-9_]{4,20})/g;
    let last = 0;
    let m;
    while ((m = re.exec(text))) {
      const before = m.index > 0 ? text[m.index - 1] : '';
      const user = /[A-Za-z0-9]/.test(before) ? null : ctx.mentionable?.(m[1].toLowerCase());
      if (!user) continue;
      if (m.index > last) out.push(document.createTextNode(text.slice(last, m.index)));
      // 押すと人の紹介（D-08）を開く。押したときの動きは conversation.js でまとめて受ける
      out.push(h('button', { type: 'button', class: `mention ${user.id === ctx.meId ? 'is-me' : ''}`, 'data-user-id': String(user.id) }, `@${Store.displayName(user)}`));
      last = m.index + m[0].length;
    }
    if (last < text.length) out.push(document.createTextNode(text.slice(last)));
    return out;
  }

  /** 段落の中の改行は、そのまま改行として出す */
  function lines(textLines, ctx) {
    const out = [];
    textLines.forEach((line, idx) => {
      if (idx > 0) out.push(h('br'));
      out.push(...inline(line, ctx));
    });
    return out;
  }

  const isTableRow = (line) => /^\s*\|.*\|\s*$/.test(line);
  const cells = (line) => line.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());

  function render(body, ctx = {}) {
    const src = body.replace(/\r\n?/g, '\n').split('\n');
    const blocks = [];
    let i = 0;
    while (i < src.length) {
      const line = src[i];
      if (/^```/.test(line)) {
        const code = [];
        i += 1;
        while (i < src.length && !/^```/.test(src[i])) code.push(src[i++]);
        i += 1;
        blocks.push(h('pre', { tabindex: '0' }, h('code', {}, code.join('\n'))));
        continue;
      }
      const heading = line.match(/^(#{1,3})\s+(.*)$/);
      if (heading) {
        blocks.push(h(`h${heading[1].length + 2}`, { class: 'md-heading' }, inline(heading[2], ctx)));
        i += 1;
        continue;
      }
      if (/^>\s?/.test(line)) {
        const quote = [];
        while (i < src.length && /^>\s?/.test(src[i])) quote.push(src[i++].replace(/^>\s?/, ''));
        blocks.push(h('blockquote', {}, lines(quote, ctx)));
        continue;
      }
      if (/^\s*([-*]|\d+\.)\s+/.test(line)) {
        const ordered = /^\s*\d+\./.test(line);
        const items = [];
        while (i < src.length && /^\s*([-*]|\d+\.)\s+/.test(src[i])) {
          const text = src[i++].replace(/^\s*([-*]|\d+\.)\s+/, '');
          const task = text.match(/^\[( |x|X)\]\s+(.*)$/);
          items.push(task
            ? h('li', { class: 'task' }, h('input', { type: 'checkbox', disabled: true, checked: task[1] !== ' ', 'aria-label': task[1] !== ' ' ? '済み' : '未済' }), ' ', inline(task[2], ctx))
            : h('li', {}, inline(text, ctx)));
        }
        blocks.push(h(ordered ? 'ol' : 'ul', {}, items));
        continue;
      }
      if (isTableRow(line) && i + 1 < src.length && /^\s*\|?\s*:?-{3,}/.test(src[i + 1])) {
        const head = cells(line);
        i += 2;
        const rows = [];
        while (i < src.length && isTableRow(src[i])) rows.push(cells(src[i++]));
        blocks.push(h('div', { class: 'table-wrap', tabindex: '0' },
          h('table', {},
            h('thead', {}, h('tr', {}, head.map((c) => h('th', {}, inline(c, ctx))))),
            h('tbody', {}, rows.map((r) => h('tr', {}, r.map((c) => h('td', {}, inline(c, ctx)))))))));
        continue;
      }
      if (line.trim() === '') {
        i += 1;
        continue;
      }
      const para = [];
      while (i < src.length && src[i].trim() !== '' && !/^(```|#{1,3}\s|>|\s*([-*]|\d+\.)\s+)/.test(src[i]) && !isTableRow(src[i])) para.push(src[i++]);
      if (para.length === 0) para.push(src[i++]);
      blocks.push(h('p', {}, lines(para, ctx)));
    }
    return h('div', { class: 'md' }, blocks);
  }

  /** 本文から、メンションになる @ユーザーID を取り出す（コードの中と、直前が英数字のものを除く） */
  function mentionedUsernames(body) {
    const withoutCode = body.replace(/```[\s\S]*?```/g, ' ').replace(/`[^`]*`/g, ' ');
    const names = new Set();
    const re = /(^|[^A-Za-z0-9])@([A-Za-z0-9_]{4,20})/g;
    let m;
    while ((m = re.exec(withoutCode))) names.add(m[2].toLowerCase());
    return [...names];
  }

  return { render, mentionedUsernames };
})();
