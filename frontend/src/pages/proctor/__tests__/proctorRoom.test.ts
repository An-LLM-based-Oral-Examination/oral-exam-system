import { describe, expect, it } from 'vitest'
import type { ProctorSeatItem } from '@/types/proctor.types'
import type { ExamAntiCheatLog } from '@/types/officialExam.types'
import {
  resolveSeatStatus as seatState,
  priority,
  groupAlerts,
  searchable,
} from '@/components/official-exams/room/roomStatus'
const seat = {
  ticketId: 't',
  isCheckedIn: true,
  examStartedAt: '09:00',
  status: 'IN_PROGRESS',
} as ProctorSeatItem
const snapshot = { shiftId: 's', reason: '', blockedDevices: new Set<string>() }
describe('Shared room seat indicators', () => {
  it('keeps suspension visible even with a confirmed receipt', () => {
    expect(
      seatState({ ...seat, isSuspended: true }, { ...snapshot, confirmed: new Set(['t']) }),
    ).toMatchObject({ active: false, received: true, label: 'Đình chỉ' })
  })
  it('keeps live tickets in progress while showing their specific status', () => {
    for (const [item, label] of [
      [{ ...seat, examStartedAt: null }, 'Đã điểm danh'],
      [{ ...seat, directCheckInVerificationStatus: 'PENDING' }, 'Cần đối chiếu'],
      [{ ...seat, isLocked: true }, 'Tạm khóa'],
      [{ ...seat, submittedAt: '09:20' }, 'Chờ xác nhận'],
    ] as const)
      expect(seatState(item)).toMatchObject({ active: true, received: false, label })
  })
  it('requires a server receipt even after submission', () => {
    const submitted = { ...seat, status: 'SUBMITTED' }
    expect(seatState(submitted).label).toBe('Chờ xác nhận')
    expect(seatState(submitted, { ...snapshot, confirmed: new Set(['other']) }).label).toBe(
      'Chờ xác nhận',
    )
    expect(seatState(submitted, { ...snapshot, confirmed: new Set(['t']) }).label).toBe(
      'Đã nộp bài',
    )
  })
  it('keeps an active student in the exam when a draft is queued', () => {
    expect(seatState(seat, { ...snapshot, pending: new Set(['t']) }).label).toBe('Đang thi')
  })
  it('separates an interruption from a violation', () => {
    const row = {
      ticketId: 't',
      status: 'IN_PROGRESS',
      resumeState: 'HOLD' as const,
      incidents: [],
      seatNumber: 1,
      studentId: 'a',
      pendingCount: 0,
      lastSyncAt: null,
    }
    expect(seatState(seat, { ...snapshot, tickets: new Map([['t', row]]) })).toMatchObject({
      label: 'Cần xác minh',
      help: true,
    })
  })
  it.each([
    ['OPEN', 'Cần xác minh', false],
    ['FORWARDED', 'Chờ Khảo thí', true],
    ['LATE_ALLOWED', 'Chờ xác nhận', false],
    ['UPLOAD_REJECTED', 'Chờ Khảo thí', true],
  ] as const)('shows %s on the affected seat only', (status, label, forwarded) => {
    const row = {
      ticketId: 't',
      studentId: 'a',
      status: 'IN_PROGRESS',
      lastSyncAt: null,
      seatNumber: 1,
      pendingCount: 1,
      incidents: [
        {
          id: 'i',
          kind: 'UPLOAD_PENDING',
          status,
          reportedAt: '09:01',
          detectedAt: '09:01',
          history: [],
        },
      ],
    }
    const recovery = { ...snapshot, tickets: new Map([['t', row]]) }
    expect(seatState(seat, recovery)).toMatchObject({ label, forwarded, received: false })
    expect(seatState({ ...seat, ticketId: 'other' }, recovery).label).toBe('Đang thi')
  })
  it('groups repeats while preserving severity and source', () => {
    const a = { eventType: 'WINDOW_BLUR', severity: 'HIGH', clientEventId: '1' } as ExamAntiCheatLog
    const report = { ...a, clientEventId: 'proctor-2' }
    const low = { ...a, severity: 'LOW', clientEventId: '3' }
    expect(
      groupAlerts([a, { ...a, clientEventId: '4' }, report, low]).map((g) => g.length),
    ).toEqual([2, 1, 1])
    expect([a, report, low].map(priority)).toEqual([2, 0, 0])
  })
  it('matches Vietnamese names without accents', () =>
    expect(searchable('Đỗ Lê Quang')).toContain('do le qu'))
})
