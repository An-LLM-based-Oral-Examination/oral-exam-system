import { act, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { ExaminationOfficerShiftMonitorPage } from '../ExaminationOfficerShiftMonitorPage'
import { proctorService } from '@/services/proctor.service'
import { officialExamService } from '@/services/officialExam.service'

const { readRecovery } = vi.hoisted(() => ({ readRecovery: vi.fn() }))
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
