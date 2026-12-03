import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ExaminationOfficerShiftMonitorPage } from '../ExaminationOfficerShiftMonitorPage'
import { proctorService } from '@/services/proctor.service'
import { officialExamService } from '@/services/officialExam.service'

vi.mock('@/services/proctor.service', () => ({
  proctorService: {
    getShiftAttendance: vi.fn(),
    suspendTicket: vi.fn(),
  },
}))

vi.mock('@/services/officialExam.service', () => ({
  officialExamService: {
    getAuditEvidence: vi.fn(),
    getAntiCheatLogs: vi.fn(),
    updateShiftStatus: vi.fn(),
    unlockTicketDevice: vi.fn(),
  },
}))

vi.mock('@/hooks/useAntiCheatHub', () => ({
  useAntiCheatHub: () => ({
    status: 'connected',
    alerts: [],
  }),
}))

describe('ExaminationOfficerShiftMonitorPage M4-3 LOCKED ticket actions', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(officialExamService.getAuditEvidence).mockResolvedValue([])
    vi.mocked(officialExamService.getAntiCheatLogs).mockResolvedValue([])
  })

  it('enables Mở khóa máy and Đình chỉ thi for LOCKED non-suspended seats while disabling SUBMITTED/suspended seats', async () => {
    vi.mocked(proctorService.getShiftAttendance).mockResolvedValue({
      shiftId: 'shift-mon-1',
      shiftName: 'Ca Giám Sát',
      roomLab: 'LAB-101',
      shiftStatus: 'in_progress',
      startTime: '2026-11-20T08:00:00.000Z',
      endTime: '2026-11-20T09:30:00.000Z',
      totalSeats: 24,
      assignedTicketsCount: 3,
      checkedInCount: 3,
      inProgressCount: 0,
      submittedCount: 1,
      suspendedCount: 1,
      seats: [
        {
          seatNumber: 1,
          ticketId: 'ticket-auto-locked',
          studentId: 'stu-1',
          studentCode: 'SE170001',
          fullName: 'SV Auto Lock',
          isOccupied: true,
          isCheckedIn: true,
          status: 'LOCKED',
          isSuspended: false,
          suspensionReason: null,
          ipAddress: null,
          checkedInAt: null,
          submittedAt: null,
          deviceId: 'DEVICE-01',
          deviceUnlockCount: 0,
          violationCount: 4,
        },
        {
          seatNumber: 2,
          ticketId: 'ticket-suspended',
          studentId: 'stu-2',
          studentCode: 'SE170002',
          fullName: 'SV Đã Đình Chỉ',
          isOccupied: true,
          isCheckedIn: true,
          status: 'LOCKED',
          isSuspended: true,
          suspensionReason: 'Vi phạm quy chế phòng thi',
          ipAddress: null,
          checkedInAt: null,
          submittedAt: null,
          deviceId: 'DEVICE-02',
          deviceUnlockCount: 0,
          violationCount: 4,
        },
        {
          seatNumber: 3,
          ticketId: 'ticket-submitted',
          studentId: 'stu-3',
          studentCode: 'SE170003',
          fullName: 'SV Đã Nộp',
          isOccupied: true,
          isCheckedIn: true,
          status: 'SUBMITTED',
          isSuspended: false,
          suspensionReason: null,
          ipAddress: null,
          checkedInAt: null,
          submittedAt: '2026-11-20T08:30:00.000Z',
          deviceId: 'DEVICE-03',
          deviceUnlockCount: 0,
          violationCount: 0,
        },
        {
          seatNumber: 4,
          ticketId: 'ticket-hard-locked',
          studentId: 'stu-4',
          studentCode: 'SE170004',
          fullName: 'SV Đã Khóa Điểm',
          isOccupied: true,
          isCheckedIn: true,
          status: 'LOCKED',
          isSuspended: false,
          isLocked: true,
          suspensionReason: null,
          ipAddress: null,
          checkedInAt: null,
          submittedAt: null,
          deviceId: 'DEVICE-04',
          deviceUnlockCount: 0,
          violationCount: 2,
        } as never,
      ],
    })

    render(
      <MemoryRouter initialEntries={['/examination-officer/monitor/shift-mon-1']}>
        <Routes>
          <Route
            path="/examination-officer/monitor/:shiftId"
            element={<ExaminationOfficerShiftMonitorPage />}
          />
        </Routes>
      </MemoryRouter>,
    )

    expect(await screen.findByText('SE170001')).toBeInTheDocument()
    expect(screen.getByText('SE170004')).toBeInTheDocument()
    const unlockButtons = screen.getAllByRole('button', { name: 'Mở khóa máy' })
    const suspendButtons = screen.getAllByRole('button', { name: 'Đình chỉ thi' })

    // Chỉ có đúng ghế #01 (LOCKED & !isSuspended & !isLocked) có 2 nút này; ghế #04 (isLocked=true) bị chặn
    expect(unlockButtons).toHaveLength(1)
    expect(suspendButtons).toHaveLength(1)
    expect(unlockButtons[0]).toBeEnabled()
    expect(suspendButtons[0]).toBeEnabled()
  })
})
