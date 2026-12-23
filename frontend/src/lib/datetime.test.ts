import { describe, expect, test } from 'vitest'
import { formatDateTime } from './datetime'

describe('日時の表示', () => {
  test('AC-F11-1 日本時間の月日と時刻にする（時と分は2桁）', () => {
    expect(formatDateTime('2026-12-31T01:00:00Z')).toBe('12月31日 10:00')
    expect(formatDateTime('2027-01-01T03:05:00Z')).toBe('1月1日 12:05')
    expect(formatDateTime('2026-12-31T15:30:00Z')).toBe('1月1日 00:30')
  })
})
