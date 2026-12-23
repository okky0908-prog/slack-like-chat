/** 日時を `12月31日 10:00` の形にする（この端末の時間帯。テストは日本時間に固定している） */
export function formatDateTime(iso: string): string {
  const date = new Date(iso)
  const time = [date.getHours(), date.getMinutes()].map((n) => String(n).padStart(2, '0')).join(':')
  return `${date.getMonth() + 1}月${date.getDate()}日 ${time}`
}
