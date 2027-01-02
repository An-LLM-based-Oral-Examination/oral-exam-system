import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { PendingIncidents } from '@/hooks/useIncidentCenter'
import { listIncidents, type PendingIncident } from '@/services/incidentCenter.service'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { ExaminationOfficerShiftMonitorPage } from '../ExaminationOfficerShiftMonitorPage'
import { proctorService } from '@/services/proctor.service'
import { officialExamService } from '@/services/officialExam.service'
import { officerDeviceActions, officerSeatStatus } from '@/components/examination-officer/officerSeatStatus'
import type { RecoveryBlock } from '@/components/official-exams/ExamRecoveryPanel'

const { readRecovery } = vi.hoisted(() => ({ readRecovery: vi.fn() }))
vi.mock('@/services/incidentCenter.service', () => ({ listIncidents: vi.fn() }))
vi.mock('@/services/examRecovery.service', () => ({ readRecovery }))
vi.mock('@/services/proctor.service', () => ({
  proctorService: { getShiftAttendance: vi.fn(), suspendTicket: vi.fn() },
}))
vi.mock('@/services/officialExam.service', () => ({
  officialExamService: {
    getAuditEvidence: vi.fn(),
    getAntiCheatLogs: vi.fn(),
    getKioskEnvironmentPolicy: vi.fn(),
    updateShiftStatus: vi.fn(),
    unlockTicketDevice: vi.fn(),
    issueEmergencyExitChallenge: vi.fn(),
  },
}))
vi.mock('@/hooks/useAntiCheatHub', () => ({
  useAntiCheatHub: () => ({ status: 'connected', alerts: [] }),
}))

const attendance = (status: 'IN_PROGRESS' | 'SUBMITTED') => ({
  shiftId: 'shift-refresh',
  shiftName: 'PEN401 refresh',
  roomLab: 'PEN 401',
  shiftStatus: 'in_progress',
  startTime: '2026-12-27T02:00:00.000Z',
  endTime: '2026-12-27T05:00:00.000Z',
  totalSeats: 24,
  assignedTicketsCount: 1,
  checkedInCount: 1,
  inProgressCount: status === 'IN_PROGRESS' ? 1 : 0,
  submittedCount: status === 'SUBMITTED' ? 1 : 0,
  suspendedCount: 0,
  seats: [{
    seatNumber: 1,
    ticketId: 'ticket-refresh',
    studentId: 'student-refresh',
    studentCode: 'PEN401-REFRESH',
    fullName: 'Sinh viên refresh',
    isOccupied: true,
    isCheckedIn: true,
    examStartedAt: '2026-12-27T02:01:10.000Z',
    status,
    isSuspended: false,
    suspensionReason: null,
    ipAddress: null,
    checkedInAt: '2026-12-27T02:01:00.000Z',
    submittedAt: status === 'SUBMITTED' ? '2026-12-27T02:02:00.000Z' : null,
    deviceId: 'device-refresh',
    deviceUnlockCount: 0,
    violationCount: 0,
  }],
})

describe('Officer seat priorities', () => {
  const seat = attendance('IN_PROGRESS').seats[0]
  const recovery: RecoveryBlock = {
    shiftId: 'shift-refresh', reason: '', blockedDevices: null,
    tickets: new Map([[seat.ticketId, {
      ticketId: seat.ticketId, studentId: seat.studentId, seatNumber: 1, status: seat.status,
      pendingCount: 0, lastSyncAt: null, resumeState: 'HOLD',
      incidents: [{
        id: 'interruption', kind: 'SESSION_INTERRUPTED', status: 'FORWARDED',
        detectedAt: '', reportedAt: '', history: [], pendingDisciplineId: 'proposal',
      }],
    }]]),
  }
  it('EO-05 distinguishes a pending upload from a blocking incident on the same device', () => {
    const locked = { ...seat, status: 'LOCKED' }
    const snapshot: RecoveryBlock = {
      ...recovery, blockedDevices: new Set([seat.ticketId]),
      tickets: new Map([[seat.ticketId, {
        ...recovery.tickets!.get(seat.ticketId)!, status: 'LOCKED', incidents: [],
        pendingCount: 2, resumeState: 'ACTIVE', hasUnresolvedRisk: true,
      }]]),
    }
    const actions = (source: RecoveryBlock, kinds: string[] = []) => {
      const view = officerSeatStatus(locked, source, new Map([[1, new Set(kinds)]]), true, false, true)
      return officerDeviceActions(locked, view, source)
    }
    expect(actions(snapshot)).toMatchObject({
      canShowUnlock: true, unlockDisabled: false, changeDisabled: true,
    })
    expect(actions(snapshot, ['DISCIPLINE'])).toMatchObject({
      unlockDisabled: true, changeDisabled: true,
    })
    expect(actions({ ...snapshot, blockedDevices: null }).unlockDisabled).toBe(true)
    expect(actions({ ...snapshot, tickets: new Map() }).unlockDisabled).toBe(true)
    const ticket = snapshot.tickets!.get(seat.ticketId)!
    ticket.hasUnverifiedIncidents = true
    expect(actions(snapshot).unlockDisabled).toBe(true)
    ticket.hasUnverifiedIncidents = false
    ticket.pendingCount = 0
    snapshot.blockedDevices!.clear()
    ticket.resumeState = 'HOLD'
    expect(actions(snapshot)).toMatchObject({ unlockDisabled: true, changeDisabled: true })
    ticket.resumeState = 'BLOCKED'
    expect(actions(snapshot)).toMatchObject({ canShowUnlock: false, changeDisabled: false })
    ticket.resumeState = 'RESUME_READY'
    expect(actions(snapshot)).toMatchObject({ unlockDisabled: false, changeDisabled: false })
    ticket.incidents = [{ ...recovery.tickets!.get(seat.ticketId)!.incidents[0], status: 'APPROVED' }]
    expect(actions(snapshot)).toMatchObject({ unlockDisabled: true, changeDisabled: true })
  })

  it('shows a linked proposal even before the inbox refreshes and respects the shift deadline', () => {
    const queue = new Map([[1, new Set(['SESSION_INTERRUPTED'])]])
    expect(officerSeatStatus(seat, recovery, queue, true, false, true).icon).toBe('proposal')
    expect(officerSeatStatus(seat, recovery, new Map(), true, false, false).flags.review).toBe(true)
    expect(officerSeatStatus(seat, recovery, queue, false, false, true).meta.label).toBe('Gián đoạn thi')
    const suspended = officerSeatStatus({ ...seat, isSuspended: true }, recovery, queue, true, false, true)
    expect(suspended.icon).toBe('suspended')
    expect(suspended.flags.review).toBe(false)
  })

  it('prioritizes delivery over interruption and never infers receipt from a status alone', () => {
    const queue = new Map([[1, new Set(['SESSION_INTERRUPTED', 'UPLOAD_PENDING'])]])
    expect(officerSeatStatus(seat, undefined, queue, true, false, true).meta.label).toBe('Sự cố gửi bài')
    const submitted = attendance('SUBMITTED').seats[0]
    expect(officerSeatStatus(submitted, undefined, queue, true, false, false).flags.received).toBe(false)
    const receipt = { ...recovery, confirmed: new Set([seat.ticketId]) }
    expect(officerSeatStatus(submitted, receipt, queue, true, false, true).icon).toBe('received')
    const absent = officerSeatStatus(submitted, receipt, queue, true, true, false)
    expect(absent.meta.label).toBe('Vắng thi')
    expect(absent.flags.received).toBe(false)
  })
})

describe('ExaminationOfficerShiftMonitorPage refreshes submission state', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  beforeEach(() => {
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
    vi.clearAllMocks()
    vi.mocked(officialExamService.getAntiCheatLogs).mockResolvedValue([])
    vi.mocked(officialExamService.getKioskEnvironmentPolicy).mockRejectedValue(new Error('Unavailable'))
    vi.mocked(proctorService.getShiftAttendance)
      .mockResolvedValueOnce(attendance('IN_PROGRESS'))
      .mockResolvedValue(attendance('SUBMITTED'))
  })

  it.each([0, 1])('checks receipts after 3 seconds with %i pending answers', async (pendingCount) => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    const row = { ticketId: 'ticket-refresh', incidents: [], lastSyncAt: null, pendingCount: 0 }
    readRecovery.mockResolvedValueOnce([{ ...row, status: 'IN_PROGRESS' }])
      .mockResolvedValue([{ ...row, status: 'SUBMITTED', pendingCount }])
    render(
      <MemoryRouter initialEntries={['/examination-officer/monitor/shift-refresh']}>
        <Routes>
          <Route path="/examination-officer/monitor/:shiftId" element={<ExaminationOfficerShiftMonitorPage />} />
        </Routes>
      </MemoryRouter>,
    )

    expect(await screen.findByText('PEN401 refresh')).toBeInTheDocument()
    expect(await screen.findByRole('button', { name: /^Đang thi 1/ })).toBeInTheDocument()
    expect(await screen.findByRole('button', { name: /^Đã nộp bài 0/ })).toBeInTheDocument()
    await act(async () => { await vi.advanceTimersByTimeAsync(3_000) })
    expect(proctorService.getShiftAttendance).toHaveBeenCalledTimes(2)
    expect(readRecovery).toHaveBeenCalledTimes(2)
    expect(screen.getByRole('button', { name: pendingCount ? /^Đã nộp bài 0/ : /^Đã nộp bài 1/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Đang thi 0/ })).toBeInTheDocument()
    await act(async () => { await vi.advanceTimersByTimeAsync(3_000) })
    expect(readRecovery).toHaveBeenCalledTimes(2)
  }, 10_000)

  it('counts seats once, preserves selection on refresh, and distinguishes discipline from alerts', async () => {
    const room = attendance('IN_PROGRESS')
    room.startTime = new Date(Date.now() - 60000).toISOString()
    room.endTime = new Date(Date.now() + 3600000).toISOString()
    room.seats = [1, 2, 3, 4, 5].map((n) => ({
      ...room.seats[0], seatNumber: n, ticketId: 'T' + n, studentCode: 'SV' + n,
      violationCount: n === 5 ? 1 : 0,
      fullName: n === 2 ? 'Đỗ Thị Hoa' : 'Thí sinh ' + n,
    }))
    vi.mocked(proctorService.getShiftAttendance).mockReset().mockResolvedValue(room)
    readRecovery.mockResolvedValue([])
    vi.mocked(officialExamService.getAntiCheatLogs).mockResolvedValue([{
      id: 'log', ticketId: 'T4', shiftId: room.shiftId, eventType: 'TAB_SWITCH',
      severity: 'HIGH', violationCount: 3, occurredAt: room.startTime,
    } as Awaited<ReturnType<typeof officialExamService.getAntiCheatLogs>>[number], {
      id: 'report', ticketId: 'T5', shiftId: room.shiftId, eventType: 'PROCTOR_REPORT',
      severity: 'HIGH', violationCount: 1, occurredAt: room.startTime,
    } as Awaited<ReturnType<typeof officialExamService.getAntiCheatLogs>>[number]])
    const issue = (seatNumber: number, kind: string) => ({
      shiftId: room.shiftId, seatNumber, kind, id: kind + seatNumber, roomLab: room.roomLab, queuedAt: room.startTime,
    })
    const items = [
      issue(1, 'SESSION_INTERRUPTED'), issue(1, 'DISCIPLINE'), issue(2, 'UPLOAD_PENDING'),
      issue(3, 'DISCIPLINE'), { ...issue(4, 'DISCIPLINE'), shiftId: 'another' },
    ]
    const page = (requests: PendingIncident[]) => (
      <MemoryRouter initialEntries={['/examination-officer/monitor/shift-refresh']}>
        <PendingIncidents.Provider value={requests}>
          <Routes>
            <Route path="/examination-officer/monitor/:shiftId" element={<ExaminationOfficerShiftMonitorPage />} />
          </Routes>
        </PendingIncidents.Provider>
      </MemoryRouter>
    )
    const { rerender } = render(page(items))
    const review = await screen.findByRole('button', { name: 'Cần xử lý 3' })
    const grid = within(screen.getByRole('group', { name: 'Sơ đồ ghế' }))
    const seat = (n: number) => grid.getByRole('button', { name: new RegExp('SV' + n) })
    expect(seat(1)).toHaveTextContent('Đề nghị đình chỉ')
    expect(seat(2)).toHaveTextContent('Sự cố gửi bài')
    expect(seat(3)).toHaveTextContent('Đề nghị đình chỉ')
    expect(seat(4)).toHaveTextContent('Đang thi')
    expect(seat(4).querySelectorAll('svg')).toHaveLength(1)
    expect(seat(5).querySelectorAll('svg')).toHaveLength(0)
    const detail = within(screen.getByRole('complementary', { name: 'Chi tiết ghế đang chọn' }))
    expect(detail.getByRole('button', { name: 'Xem đề nghị đình chỉ' })).toBeEnabled()
    expect(detail.queryByText('Đình chỉ thi')).toBeNull()
    expect(detail.queryByText(/Vi phạm:/)).toBeNull()
    expect(detail.getByText('Đã điểm danh')).toBeVisible()
    vi.mocked(listIncidents).mockResolvedValueOnce([])
    const refresh = vi.fn()
    window.addEventListener('oes:refresh-incidents', refresh, { once: true })
    fireEvent.click(detail.getByRole('button', { name: 'Xem đề nghị đình chỉ' }))
    await waitFor(() => expect(refresh).toHaveBeenCalledOnce())
    expect(screen.queryByRole('dialog')).toBeNull()
    fireEvent.click(seat(4))
    expect(detail.queryByText('Xem đề nghị đình chỉ')).toBeNull()
    const discipline = detail.getByText('Kỷ luật phòng thi')
    expect(discipline.closest('details')).not.toHaveAttribute('open')
    fireEvent.click(discipline)
    expect(detail.getByRole('button', { name: 'Đình chỉ thi' })).toBeVisible()
    fireEvent.click(seat(2))
    expect(detail.getByText('Kỷ luật phòng thi').closest('details')).not.toHaveAttribute('open')
    expect(detail.queryByText('Nhật ký giám sát')).toBeNull()
    fireEvent.click(review)
    expect(seat(4)).toHaveAttribute('data-match', 'false')
    expect(seat(1)).toHaveAttribute('aria-pressed', 'true')
    rerender(page(items.slice(1).filter((item) => item.seatNumber !== 1)))
    expect(seat(1)).toHaveAttribute('aria-pressed', 'true')
    expect(seat(1)).toHaveAttribute('data-match', 'false')
    fireEvent.click(seat(3))
    rerender(page([issue(2, 'UPLOAD_PENDING')]))
    expect(seat(3)).toHaveAttribute('aria-pressed', 'true')
    expect(seat(3)).toHaveAttribute('data-match', 'false')
    rerender(page(items))
    const search = screen.getByRole('searchbox', { name: 'Tìm ghế hoặc thí sinh' })
    fireEvent.change(search, { target: { value: 'do thi hoa' } })
    expect(seat(2)).toHaveAttribute('data-match', 'true')
    expect(seat(3)).toHaveAttribute('data-match', 'false')
    fireEvent.change(search, { target: { value: '#03' } })
    expect(seat(3)).toHaveAttribute('data-match', 'true')
  })

  it('refreshes immediately when the page regains focus', async () => {
    readRecovery.mockResolvedValue([])
    render(
      <MemoryRouter initialEntries={['/examination-officer/monitor/shift-refresh']}>
        <Routes>
          <Route path="/examination-officer/monitor/:shiftId" element={<ExaminationOfficerShiftMonitorPage />} />
        </Routes>
      </MemoryRouter>,
    )
    expect(await screen.findByText('PEN401 refresh')).toBeInTheDocument()
    await screen.findByRole('button', { name: /^Đang thi 1/ })
    await act(async () => { window.dispatchEvent(new Event('focus')) })
    await waitFor(() => expect(proctorService.getShiftAttendance).toHaveBeenCalledTimes(2))
  })
})
