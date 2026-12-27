import type { Element, ElementContent, Root, RootContent, Text } from 'hast'
import type { Nodes, Root as MarkdownRoot } from 'mdast'
import type { ReactElement } from 'react'
import Markdown, { type Components } from 'react-markdown'
import remarkBreaks from 'remark-breaks'
import remarkGfm from 'remark-gfm'
import type { Mention } from './api/client'

// 本文のマークダウン（docs/features.md F-34・F-37）。HTML は動かさず、文字として出す

/** 入れ子の深さの上限。これより深い本文は、読むのにも描くのにも時間がかかり、落ちることもある */
const DEPTH_MAX = 100
/** 行の先頭に並ぶ、引用と箇条書きの印 */
const NESTING = /^(?:[ \t]*(?:>|(?:[-+*]|\d{1,9}[.)])(?=[ \t])))+/gm
const NESTING_MARK = />|[-+*]|\d+[.)]/g
/** サーバーの Mentions.java と同じ決まり */
const MENTION = /(?<![A-Za-z0-9])@([A-Za-z0-9_]{4,20})(?![A-Za-z0-9_])/g
/** 画面の見出し（h1・h2）より下の段にする */
const HEADINGS: Record<string, string> = { h1: 'h3', h2: 'h4', h3: 'h5', h4: 'h6', h5: 'h6' }

const text = (value: string): Text => ({ type: 'text', value })

const element = (
  tagName: string,
  properties: Element['properties'],
  children: ElementContent[],
): Element => ({ type: 'element', tagName, properties, children })

const isWebUrl = (url: unknown): url is string =>
  typeof url === 'string' && /^https?:\/\//i.test(url)

const link = (href: string, children: ElementContent[]) =>
  element('a', { href, target: '_blank', rel: ['noopener', 'noreferrer'] }, children)

/** 脚注は使わない。書いたままの文字に戻す */
function remarkWithoutFootnotes() {
  return (tree: MarkdownRoot, file: { value: unknown }) => {
    const source = String(file.value)
    const restore = (node: Nodes): Nodes => {
      if (node.type === 'footnoteReference' || node.type === 'footnoteDefinition') {
        const { start, end } = node.position!
        const value = source.slice(start.offset, end.offset)
        return node.type === 'footnoteReference'
          ? { type: 'text', value }
          : { type: 'paragraph', children: [{ type: 'text', value }] }
      }
      if ('children' in node) {
        node.children = node.children.map(restore) as typeof node.children
      }
      return node
    }
    restore(tree)
  }
}

/** 組み立てた木を、画面に出してよい形に直す */
function rehypeChat({ mentions }: { mentions: Mention[] }) {
  const ids = new Map(mentions.map((m) => [m.username, m.userId]))

  /** 文字の中の、決まった人の @ユーザーID を <user-mention> にする */
  function splitMentions(value: string): ElementContent[] {
    const parts: ElementContent[] = []
    let end = 0
    for (const found of value.matchAll(MENTION)) {
      const userId = ids.get(found[1].toLowerCase())
      if (userId !== undefined) {
        parts.push(
          text(value.slice(end, found.index)),
          element('user-mention', { dataUserId: userId }, [text(found[0])]),
        )
        end = found.index + found[0].length
      }
    }
    return [...parts, text(value.slice(end))].filter((p) => p.type !== 'text' || p.value !== '')
  }

  /** HTML のタグ。書いたままの文字にする */
  function plainHtml(value: string, isBlock: boolean): ElementContent[] {
    const lines = value
      .split('\n')
      .flatMap((line, i) => (i === 0 ? [text(line)] : [element('br', {}, []), text(line)]))
    return isBlock ? [element('p', {}, lines)] : lines
  }

  function convert(node: RootContent, parent: string, inLink: boolean, depth: number) {
    if (depth > DEPTH_MAX) {
      throw new Error('入れ子が深すぎます')
    }
    if (node.type === 'text') {
      return inLink || parent === 'code' ? [node] : splitMentions(node.value)
    }
    if (node.type === 'raw') {
      return plainHtml(node.value, parent === 'root' || parent === 'blockquote')
    }
    return node.type === 'element' ? convertElement(node, inLink, depth) : []
  }

  function convertElement(node: Element, inLink: boolean, depth: number): ElementContent[] {
    const { tagName, properties } = node
    if (tagName === 'img') {
      // 外の画像は読み込まない（AC-F34-3）
      const label = text(`画像：${properties.alt || properties.src}`)
      return [!inLink && isWebUrl(properties.src) ? link(properties.src, [label]) : label]
    }
    if (tagName === 'input') {
      const label = properties.checked ? '済み' : '未完了'
      return [
        element('span', { role: 'img', ariaLabel: label }, [text(properties.checked ? '☑' : '☐')]),
      ]
    }
    const isLink = tagName === 'a'
    const children = node.children.flatMap((child) =>
      convert(child, tagName, inLink || isLink, depth + 1),
    )
    if (isLink) {
      return isWebUrl(properties.href) ? [link(properties.href, children)] : children
    }
    const converted = { ...node, tagName: HEADINGS[tagName] ?? tagName, children }
    // 表とコードブロックは、その中だけで横にスクロールする。キーボードでも動かせるように、フォーカスを置ける
    if (tagName === 'pre') {
      return [{ ...converted, properties: { ...properties, tabIndex: 0 } }]
    }
    return [tagName === 'table' ? element('div', { tabIndex: 0 }, [converted]) : converted]
  }

  return (tree: Root): Root => ({
    ...tree,
    children: tree.children.flatMap((child) => convert(child, 'root', false, 1)),
  })
}

/**
 * 本文を、画面に出す形にする。メンションは <user-mention data-user-id> になるので、components で見た目を決める。
 * 入れ子が深すぎて読めなければ null（書いたままの文字で出す）
 */
export function renderMarkdown(
  body: string,
  mentions: Mention[],
  components?: Components,
): ReactElement | null {
  const nesting = [...body.matchAll(NESTING)].map(([marks]) => marks.match(NESTING_MARK)!.length)
  if (nesting.some((depth) => depth > DEPTH_MAX)) {
    return null
  }
  try {
    // 部品として描くと、失敗を受け止められないので、関数として呼ぶ（中で hook は使っていない）
    return Markdown({
      children: body,
      remarkPlugins: [
        // 「10~20」のような1つの ~ は、打ち消し線にしない
        [remarkGfm, { singleTilde: false }],
        remarkWithoutFootnotes,
        remarkBreaks,
      ],
      rehypePlugins: [[rehypeChat, { mentions }]],
      components,
    })
  } catch {
    return null
  }
}
