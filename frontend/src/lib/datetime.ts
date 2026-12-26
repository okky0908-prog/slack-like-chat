/** 日時を `12月31日 10:00` の形にする（この端末の時間帯。テストは日本時間に固定している） */
export function formatDateTime(iso: string): string {
  return `${monthDay(new Date(iso))} ${formatTime(iso)}`
}

/** 投稿の時刻。`10:02` */
export function formatTime(iso: string): string {
  const date = new Date(iso)
  return [date.getHours(), date.getMinutes()].map((n) => String(n).padStart(2, '0')).join(':')
}

/** 日付の線。今年なら `12月18日`、ほかの年なら `2025年12月18日` */
export function formatDay(iso: string, now = new Date()): string {
  const date = new Date(iso)
  return date.getFullYear() === now.getFullYear() ? monthDay(date) : yearMonthDay(date)
}

/** 時刻に合わせたときに出す、年からの日時。`2026年12月18日 10:02` */
export function formatFullDateTime(iso: string): string {
  return `${yearMonthDay(new Date(iso))} ${formatTime(iso)}`
}

function monthDay(date: Date) {
  return `${date.getMonth() + 1}月${date.getDate()}日`
}

function yearMonthDay(date: Date) {
  return `${date.getFullYear()}年${monthDay(date)}`
}
