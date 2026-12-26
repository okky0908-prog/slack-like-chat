import { describe, expect, test } from 'vitest'
import { formatDateTime, formatDay, formatFullDateTime, formatTime } from './datetime'

describe('日時の表示', () => {
  test('AC-F11-1 日本時間の月日と時刻にする（時と分は2桁）', () => {
    expect(formatDateTime('2026-12-31T01:00:00Z')).toBe('12月31日 10:00')
    expect(formatDateTime('2027-01-01T03:05:00Z')).toBe('1月1日 12:05')
    expect(formatDateTime('2026-12-31T15:30:00Z')).toBe('1月1日 00:30')
  })

  test('投稿の時刻と_合わせたときの年月日', () => {
    expect(formatTime('2026-12-17T16:02:00Z')).toBe('01:02')
    expect(formatFullDateTime('2026-12-17T16:02:00Z')).toBe('2026年12月18日 01:02')
  })

  test('日付の線は_今年なら月日_ほかの年なら年も出す', () => {
    const now = new Date('2026-12-27T00:00:00Z')
    expect(formatDay('2026-01-01T00:00:00Z', now)).toBe('1月1日')
    expect(formatDay('2025-12-31T14:59:00Z', now)).toBe('2025年12月31日')
    expect(formatDay('2025-12-31T15:00:00Z', now)).toBe('1月1日')
  })
})
