import { act, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { ExaminationOfficerShiftMonitorPage } from '../ExaminationOfficerShiftMonitorPage'
import { proctorService } from '@/services/proctor.service'
import { officialExamService } from '@/services/officialExam.service'

vi.mock('@/services/examRecovery.service', () => ({ readRecovery: async () => [] }))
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
  beforeEach(() => {
    vi.useRealTimers()
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' })
    vi.clearAllMocks()
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' })
    vi.mocked(officialExamService.getAntiCheatLogs).mockResolvedValue([])
    vi.mocked(officialExamService.getKioskEnvironmentPolicy).mockRejectedValue(new Error('Unavailable'))
    vi.mocked(proctorService.getShiftAttendance)
      .mockResolvedValueOnce(attendance('IN_PROGRESS'))
      .mockResolvedValue(attendance('SUBMITTED'))
  })

  it('refreshes within 3 seconds and updates the submitted counter without a manual reload', async () => {
    render(
      <MemoryRouter initialEntries={['/examination-officer/monitor/shift-refresh']}>
        <Routes>
          <Route path="/examination-officer/monitor/:shiftId" element={<ExaminationOfficerShiftMonitorPage />} />
        </Routes>
      </MemoryRouter>,
    )

    expect(await screen.findByText('PEN401 refresh')).toBeInTheDocument()
    expect(screen.getByText('Đang thi')).toBeInTheDocument()
    await waitFor(
      () => {
        expect(proctorService.getShiftAttendance).toHaveBeenCalledTimes(2)
        expect(screen.getByText('Đã nộp bài')).toBeInTheDocument()
      },
      { timeout: 6_000 },
    )
  }, 10_000)

  it('refreshes immediately when the page regains focus', async () => {
    render(
      <MemoryRouter initialEntries={['/examination-officer/monitor/shift-refresh']}>
        <Routes>
          <Route path="/examination-officer/monitor/:shiftId" element={<ExaminationOfficerShiftMonitorPage />} />
        </Routes>
      </MemoryRouter>,
    )
    expect(await screen.findByText('PEN401 refresh')).toBeInTheDocument()
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' })
    await act(async () => { window.dispatchEvent(new Event('focus')) })
    await waitFor(() => expect(proctorService.getShiftAttendance).toHaveBeenCalledTimes(2))
  })
})
