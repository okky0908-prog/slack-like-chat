// 検索の条件と、結果の見せ方（docs/screens.md S-25、docs/features.md F-38・F-43）

/** URL に入れる条件。空なら、絞り込まない */
export interface Conditions {
  /** 言葉。前後の空白は除いてある */
  q: string
  /** 投稿した人の ID */
  from: string
  /** チャンネルか DM の ID */
  in: string
  /** 始まりの日と、終わりの日（YYYY-MM-DD）。どちらの日も含む */
  after: string
  before: string
}

export const NO_CONDITIONS: Conditions = { q: '', from: '', in: '', after: '', before: '' }

/** その日から days 日あとの、この端末の時間帯での 0時。日付として読めなければ null */
function midnight(day: string, days = 0): Date | null {
  const found = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day)
  if (!found) {
    return null
  }
  const [year, month, date] = found.slice(1).map(Number)
  const isReal = new Date(year, month - 1, date).getDate() === date
  return isReal ? new Date(year, month - 1, date + days) : null
}

export function readConditions(params: URLSearchParams): Conditions {
  const get = (key: string) => params.get(key) ?? ''
  const id = (key: string) => (/^[1-9]\d{0,15}$/.test(get(key)) ? get(key) : '')
  const day = (key: string) => (midnight(get(key)) ? get(key) : '')
  return {
    q: get('q').trim(),
    from: id('from'),
    in: id('in'),
    after: day('after'),
    before: day('before'),
  }
}

export const hasCondition = (conditions: Conditions) =>
  Object.values(conditions).some((value) => value !== '')

/** 空のものを除いて、`?` のあとの形にする */
export function toQuery(values: Record<string, string>): string {
  return new URLSearchParams(Object.entries(values).filter(([, value]) => value !== '')).toString()
}

/** API に送る形。日付は、始まりの日の0時以上、終わりの日の翌日の0時未満にする（docs/api.md 2.6） */
export function apiQuery(conditions: Conditions, olderThan?: number): string {
  return toQuery({
    ...conditions,
    after: midnight(conditions.after)?.toISOString() ?? '',
    before: midnight(conditions.before, 1)?.toISOString() ?? '',
    olderThan: olderThan === undefined ? '' : String(olderThan),
  })
}

export interface ExcerptPart {
  text: string
  /** 探した語に一致したところ */
  hit: boolean
}

/** 切り出す長さと、最初に一致した語の前に出す長さ */
const EXCERPT_LENGTH = 120
const EXCERPT_LEAD = 30

/** 結果に出す本文。最初に一致した語のまわりを切り出し、一致したところで分ける */
export function excerpt(body: string, q: string): ExcerptPart[] {
  const line = body.replace(/\s+/g, ' ')
  const words = q
    .split(/\s+/)
    .filter((word) => word !== '')
    // 「見積」と「見積もり」なら、長いほうで一致させる
    .toSorted((a, b) => b.length - a.length)
    .map((word) => word.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&'))
  const pattern = words.length > 0 ? new RegExp(`(${words.join('|')})`, 'giu') : null
  const start = Math.max(0, (pattern ? line.search(pattern) : 0) - EXCERPT_LEAD)
  const end = start + EXCERPT_LENGTH
  // 絵文字の途中で切ったら、残った半分を除く
  const cut = line
    .slice(start, end)
    .replace(/^[\uDC00-\uDFFF]/, '')
    .replace(/[\uD800-\uDBFF]$/, '')
  // かっこで囲んだ式で分けると、奇数番目が一致したところになる
  const parts = (pattern ? cut.split(pattern) : [cut]).map((text, i) => ({
    text,
    hit: i % 2 === 1,
  }))
  const dots = { text: '…', hit: false }
  return [...(start > 0 ? [dots] : []), ...parts, ...(end < line.length ? [dots] : [])].filter(
    (part) => part.text !== '',
  )
}
