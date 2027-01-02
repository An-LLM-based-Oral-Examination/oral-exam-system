import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { BrowserRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ProctorAttendancePage } from '../ProctorAttendancePage'
import { proctorService } from '@/services/proctor.service'
import { officialExamService } from '@/services/officialExam.service'
import type { ProctorSeatItem } from '@/types/proctor.types'
import { useAuth } from '@/hooks/useAuth'
import { useAntiCheatHub } from '@/hooks/useAntiCheatHub'

import { toast } from '@/components/common/toastStore'
import { readRecovery } from '@/services/examRecovery.service'

vi.mock('@/services/examRecovery.service', () => ({ readRecovery: vi.fn(async () => []) }))
vi.mock('@/services/incidentCenter.service', () => ({ roomReviews: async () => [] }))

vi.mock('@/services/proctor.service', () => ({
  proctorService: {
    getShiftAttendance: vi.fn(),
    updateTicketAttendance: vi.fn(),
    recordViolation: vi.fn(),
    suspendTicket: vi.fn(),
    confirmDirectCheckInVerification: vi.fn(),
  },
}))

vi.mock('@/services/officialExam.service', () => ({
  officialExamService: {
    getShifts: vi.fn(),
  },
}))

vi.mock('@/hooks/useAuth', () => ({
  useAuth: vi.fn(),
}))

vi.mock('@/hooks/useAntiCheatHub', () => ({
  useAntiCheatHub: vi.fn(),
}))

const getShiftAttendance = vi.mocked(proctorService.getShiftAttendance)
const updateTicketAttendance = vi.mocked(proctorService.updateTicketAttendance)
const getShifts = vi.mocked(officialExamService.getShifts)
const mockReadRecovery = vi.mocked(readRecovery)
const mockUseAuth = vi.mocked(useAuth)
const mockUseAntiCheatHub = vi.mocked(useAntiCheatHub)

function createSeats(totalSeats: number) {
  return Array.from({ length: totalSeats }, (_, idx) => {
    const seatNumber = idx + 1
    if (seatNumber === 1) {
      return {
        seatNumber: 1,
        isOccupied: true,
        ticketId: 'ticket-1',
        studentId: 'student-1',
        studentCode: 'SE170001',
        fullName: 'Nguyễn Văn A',
        ipAddress: '192.168.1.10',
        deviceId: 'BYOD-WIN-01',
        violationCount: 1,
        setCode: 'BANK-ABCDEF1234567890',
        examCode: 'PRN231-FA26-01',
        status: 'SCHEDULED',
        isCheckedIn: false,
        isSuspended: false,
        suspensionReason: null,
        checkedInAt: null,
        submittedAt: null,
      }
    }
    return {
      seatNumber,
      isOccupied: false,
      ticketId: null,
      studentId: null,
      studentCode: null,
      fullName: null,
      ipAddress: null,
      deviceId: null,
      violationCount: 0,
      setCode: null,
      examCode: null,
      status: null,
      isCheckedIn: false,
      isSuspended: false,
      suspensionReason: null,
      checkedInAt: null,
      submittedAt: null,
    }
  })
}

describe('ProctorAttendancePage — Room layout, BYOD device & realtime alerts', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockReadRecovery.mockResolvedValue([])
    window.history.replaceState({}, '', '/')
    mockUseAuth.mockReturnValue({
      user: {
        id: 'proctor-1',
        email: 'proctor@fpt.edu.vn',
        fullName: 'Giám thị 1',
        role: 'Proctor',
      },
      isAuthenticated: true,
    } as never)
    getShifts.mockResolvedValue([
      {
        id: 'shift-cap',
        sessionId: 'session-1',
        shiftName: 'Ca sáng Lab 201',
        roomLab: 'Lab 201',
        startTime: '2026-11-20T08:00:00.000Z',
        endTime: '2026-11-20T09:30:00.000Z',
        proctorUserId: 'proctor-1',
        examinerUserId: 'examiner-1',
        proctorName: 'Giám thị 1',
        examinerName: 'Giám khảo 1',
        status: 'scheduled',
      },
      {
        id: 'shift-24',
        sessionId: 'session-1',
        shiftName: 'Ca mặc định 24',
        roomLab: 'Lab 202',
        startTime: '2026-11-20T10:00:00.000Z',
        endTime: '2026-11-20T11:30:00.000Z',
        proctorUserId: 'proctor-1',
        examinerUserId: 'examiner-1',
        proctorName: 'Giám thị 1',
        examinerName: 'Giám khảo 1',
        status: 'scheduled',
      },
    ])
    mockUseAntiCheatHub.mockReturnValue({
      status: 'connected',
      isConnected: true,
      alerts: [
        {
          id: 'alert-1',
          clientEventId: 'evt-1',
          ticketId: 'ticket-1',
          shiftId: 'shift-cap',
          studentId: 'student-1',
          studentCode: 'SE170001',
          studentName: 'Nguyễn Văn A',
          eventType: 'WINDOW_BLUR',
          severity: 'HIGH',
          details: 'Mất tiêu điểm màn hình Kiosk',
          violationCount: 2,
          occurredAt: '2026-11-20T08:10:00.000Z',
        },
      ],
      latestAlert: null,
      incidentRevision: 0,
      reconnectVersion: 0,
      lastError: null,
      clearAlerts: vi.fn(),
    })
  })

  it('only warns on an interrupted live connection and has no sound controls', () => {
    const hub = mockUseAntiCheatHub(null)
    const { rerender } = render(<ProctorAttendancePage />, { wrapper: BrowserRouter })
    expect(screen.queryByText(/Giám sát trực tiếp/)).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Âm báo/ })).not.toBeInTheDocument()
    for (const status of ['offline', 'reconnecting', 'connected'] as const) {
      mockUseAntiCheatHub.mockReturnValue({ ...hub, status, isConnected: status === 'connected' })
      rerender(<ProctorAttendancePage />)
      expect(Boolean(screen.queryByText('Giám sát trực tiếp gián đoạn'))).toBe(
        status !== 'connected',
      )
    }
  })
  it.each([24, 30, 40])(
    'opens the assigned room and renders %i seats, live alerts without technical identifiers',
    async (totalSeats) => {
      window.history.replaceState({}, '', '/proctor/attendance?shiftId=shift-cap')
      getShiftAttendance.mockResolvedValue({
        shiftId: 'shift-cap',
        shiftName: `Ca ${totalSeats} ghế`,
        roomLab: 'Lab 201',
        shiftStatus: 'SCHEDULED',
        startTime: '2026-11-20T08:00:00.000Z',
        endTime: '2026-11-20T09:30:00.000Z',
        totalSeats,
        assignedTicketsCount: 1,
        checkedInCount: 0,
        inProgressCount: 0,
        submittedCount: 0,
        suspendedCount: 0,
        seats: createSeats(totalSeats),
      })

      render(<ProctorAttendancePage />, { wrapper: BrowserRouter })
      expect(screen.queryByPlaceholderText('Nhập Shift ID')).not.toBeInTheDocument()

      const seats = await screen.findByRole('region', { name: 'Sơ đồ phòng thi' })
      expect(screen.queryByRole('heading', { name: 'Sơ đồ phòng thi' })).not.toBeInTheDocument()
      expect(getShiftAttendance).toHaveBeenCalledWith('shift-cap')
      expect(screen.queryByText('PRN231-FA26-01')).not.toBeInTheDocument()
      expect(screen.queryByText(/BANK-ABCDEF1234567890/)).not.toBeInTheDocument()
      expect(screen.queryByText('BYOD-WIN-01')).not.toBeInTheDocument()
      expect(within(seats).getByLabelText('Cảnh báo mới')).toBeInTheDocument()
      expect(screen.getByText(/Mất tiêu điểm màn hình Kiosk/)).toBeInTheDocument()
      expect(screen.getByText(`#${String(totalSeats).padStart(2, '0')}`)).toBeInTheDocument()
      if (totalSeats < 40) {
        expect(screen.queryByText('#40')).not.toBeInTheDocument()
      }
    },
  )

  it('does not expose seat change controls on the student panel', async () => {
    window.history.replaceState({}, '', '/proctor/attendance?shiftId=shift-24')
    getShiftAttendance.mockResolvedValue({
      shiftId: 'shift-24',
      shiftName: 'Ca mặc định 24',
      roomLab: 'Lab 202',
      shiftStatus: 'SCHEDULED',
      startTime: '2026-11-20T10:00:00.000Z',
      endTime: '2026-11-20T11:30:00.000Z',
      totalSeats: 24,
      assignedTicketsCount: 1,
      checkedInCount: 0,
      inProgressCount: 0,
      submittedCount: 0,
      suspendedCount: 0,
      seats: createSeats(24),
    })

    render(<ProctorAttendancePage />, { wrapper: BrowserRouter })
    fireEvent.click(await screen.findByRole('button', { name: /#01/i }))

    expect(screen.queryByLabelText('Số ghế mới')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Đổi ghế/i })).not.toBeInTheDocument()
  })

  it('does not expose EO ticket suspension controls on ProctorAttendancePage', async () => {
    window.history.replaceState({}, '', '/proctor/attendance?shiftId=shift-24')
    mockUseAuth.mockReturnValue({
      user: {
        id: 'eo-1',
        email: 'eo@fpt.edu.vn',
        fullName: 'Khảo thí',
        role: 'ExaminationOfficer',
      },
      isAuthenticated: true,
    } as never)
    getShiftAttendance.mockResolvedValue({
      shiftId: 'shift-24',
      shiftName: 'Ca mặc định 24',
      roomLab: 'Lab 202',
      shiftStatus: 'IN_PROGRESS',
      startTime: '2026-11-20T10:00:00.000Z',
      endTime: '2026-11-20T11:30:00.000Z',
      totalSeats: 24,
      assignedTicketsCount: 1,
      checkedInCount: 1,
      inProgressCount: 1,
      submittedCount: 0,
      suspendedCount: 0,
      seats: createSeats(24),
    })

    render(<ProctorAttendancePage />, { wrapper: BrowserRouter })
    const seat1Button = await screen.findByRole('button', { name: /#01/i })
    fireEvent.click(seat1Button)

    expect(screen.queryByLabelText(/Lý do đình chỉ vé thi/i)).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Đình chỉ vé/i })).not.toBeInTheDocument()
    expect(proctorService.suspendTicket).not.toHaveBeenCalled()
  })

  it('shows retry alert when getShifts fails and recovers on clicking Thử lại', async () => {
    getShifts.mockRejectedValueOnce(new Error('Network offline'))
    getShiftAttendance.mockResolvedValue({
      shiftId: 'shift-cap',
      shiftName: 'Ca sáng Lab 201',
      roomLab: 'Lab 201',
      shiftStatus: 'SCHEDULED',
      startTime: '2026-11-20T08:00:00.000Z',
      endTime: '2026-11-20T09:30:00.000Z',
      totalSeats: 24,
      assignedTicketsCount: 1,
      checkedInCount: 0,
      inProgressCount: 0,
      submittedCount: 0,
      suspendedCount: 0,
      seats: createSeats(24),
    })
    render(<ProctorAttendancePage />, { wrapper: BrowserRouter })

    const alert = await screen.findByRole('alert')
    expect(alert).toBeInTheDocument()
    const retryButton = screen.getByRole('button', { name: /Thử lại/i })
    expect(retryButton).toBeEnabled()

    fireEvent.click(retryButton)
    expect(await screen.findByRole('heading', { name: 'Không có ca đang diễn ra' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Xem lịch sử coi thi' })).toHaveAttribute(
      'href', '/proctor/history',
    )
    expect(getShiftAttendance).not.toHaveBeenCalled()
    expect(getShifts).toHaveBeenCalledTimes(2)
  })

  it.each([false, true])(
    'registers a report with suspension requested only when selected (%s)',
    async (requestSuspension) => {
      window.history.replaceState({}, '', '/proctor/attendance?shiftId=shift-24')
      getShiftAttendance.mockResolvedValue({
        shiftId: 'shift-24',
        shiftName: 'Ca sáng',
        roomLab: 'Lab 202',
        shiftStatus: 'IN_PROGRESS',
        startTime: new Date(Date.now() - 60_000).toISOString(),
        endTime: new Date(Date.now() + 3_600_000).toISOString(),
        totalSeats: 1,
        assignedTicketsCount: 1,
        checkedInCount: 1,
        inProgressCount: 1,
        submittedCount: 0,
        suspendedCount: 0,
        seats: [{ ...createSeats(1)[0], status: 'IN_PROGRESS', isCheckedIn: true }],
      })
      render(<ProctorAttendancePage />, { wrapper: BrowserRouter })
      fireEvent.click(await screen.findByRole('button', { name: /#01/i }))
      fireEvent.click(screen.getByRole('button', { name: 'Lập biên bản' }))
      expect(screen.getByRole('radio', { name: 'Chỉ ghi nhận biên bản' })).toBeChecked()
      if (requestSuspension)
        fireEvent.click(screen.getByRole('radio', { name: /Đề nghị Khảo thí/ }))
      fireEvent.change(screen.getByRole('textbox', { name: /Nội dung biên bản/ }), {
        target: { value: 'Sử dụng điện thoại' },
      })
      fireEvent.click(screen.getByRole('button', { name: 'Gửi biên bản' }))
      await waitFor(() =>
        expect(proctorService.recordViolation).toHaveBeenCalledWith(
          'shift-24',
          expect.objectContaining({
            requestSuspension,
            ticketId: 'ticket-1',
            details: 'Sử dụng điện thoại',
          }),
        ),
      )
      expect(proctorService.suspendTicket).not.toHaveBeenCalled()
    },
  )

  it.each([false, true])('limits the receipt warning to shift end (ended=%s)', async (ended) => {
    window.history.replaceState({}, '', '/proctor/attendance?shiftId=shift-24')
    const startTime = new Date(Date.now() - 60_000).toISOString()
    mockReadRecovery.mockRejectedValueOnce(new Error('offline'))
    getShiftAttendance.mockResolvedValue({
      shiftId: 'shift-24',
      shiftName: 'Ca mặc định 24',
      roomLab: 'Lab 202',
      shiftStatus: 'IN_PROGRESS',
      startTime,
      endTime: new Date(Date.now() + (ended ? -1000 : 60_000)).toISOString(),
      totalSeats: 24,
      assignedTicketsCount: 1,
      checkedInCount: 1,
      inProgressCount: 1,
      submittedCount: 0,
      suspendedCount: 0,
      seats: createSeats(24).map((seat) => seat.seatNumber === 1
        ? { ...seat, status: 'IN_PROGRESS', isCheckedIn: true, examStartedAt: startTime }
        : seat),
    })
    render(<ProctorAttendancePage />, { wrapper: BrowserRouter })
    const icon = /Chưa cập nhật được trạng thái nộp bài/
    const warning = /Chỉ giữ lại sinh viên/
    expect(await screen.findByText(ended ? warning : icon)).toBeInTheDocument()
    expect(screen.queryByText(ended ? icon : warning)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /Làm mới/i }))
    await waitFor(() => expect(screen.queryByText(ended ? warning : icon)).toBeNull())
  })

  it('shows only violation report after check-in, including SUBMITTED tickets', async () => {
    window.history.replaceState({}, '', '/proctor/attendance?shiftId=shift-24')
    const seats: ProctorSeatItem[] = createSeats(24).map((seat) =>
      seat.seatNumber === 1 ? { ...seat, status: 'SUBMITTED', isCheckedIn: true } : seat,
    )
    getShiftAttendance.mockResolvedValue({
      shiftId: 'shift-24',
      shiftName: 'Ca mặc định 24',
      roomLab: 'Lab 202',
      shiftStatus: 'IN_PROGRESS',
      startTime: new Date(Date.now() - 60_000).toISOString(),
      endTime: new Date(Date.now() + 3_600_000).toISOString(),
      totalSeats: 24,
      assignedTicketsCount: 1,
      checkedInCount: 1,
      inProgressCount: 0,
      submittedCount: 1,
      suspendedCount: 0,
      seats,
    })

    render(<ProctorAttendancePage />, { wrapper: BrowserRouter })
    fireEvent.click(await screen.findByRole('button', { name: /#01/i }))
    expect(screen.queryByRole('button', { name: /Có mặt/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Ghi vắng/i })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Lập biên bản' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Đổi ghế/i })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Lập biên bản' }))
    expect(screen.queryByRole('radio', { name: /Đề nghị Khảo thí/ })).toBeNull()
  })

  it('hides violation report before check-in and only shows Có mặt', async () => {
    window.history.replaceState({}, '', '/proctor/attendance?shiftId=shift-24')
    const seats: ProctorSeatItem[] = createSeats(24).map((seat) =>
      seat.seatNumber === 1
        ? { ...seat, status: 'SCHEDULED', isCheckedIn: false, deviceId: null }
        : seat,
    )
    getShiftAttendance.mockResolvedValue({
      shiftId: 'shift-24',
      shiftName: 'Ca mặc định 24',
      roomLab: 'Lab 202',
      shiftStatus: 'IN_PROGRESS',
      startTime: '2026-11-20T10:00:00.000Z',
      endTime: '2026-11-20T11:30:00.000Z',
      totalSeats: 24,
      assignedTicketsCount: 1,
      checkedInCount: 0,
      inProgressCount: 0,
      submittedCount: 0,
      suspendedCount: 0,
      seats,
    })

    render(<ProctorAttendancePage />, { wrapper: BrowserRouter })
    fireEvent.click(await screen.findByRole('button', { name: /#01/i }))
    expect(screen.getByRole('button', { name: /Có mặt/i })).toBeEnabled()
    expect(screen.getByRole('button', { name: /Báo vắng/i })).toBeEnabled()
    expect(screen.queryByRole('button', { name: 'Lập biên bản' })).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Số ghế mới')).not.toBeInTheDocument()
  })

  it('opens the in-progress shift by default and honors a room selected from the list', async () => {
    getShifts.mockResolvedValue([
      {
        id: 'shift-scheduled-later',
        sessionId: 'session-1',
        shiftName: 'Ca Chiều',
        roomLab: 'Lab 301',
        startTime: '2026-12-10T14:00:00.000Z',
        endTime: '2026-12-10T15:30:00.000Z',
        proctorUserId: 'proctor-1',
        examinerUserId: 'examiner-1',
        proctorName: 'Giám thị 1',
        examinerName: 'Giám khảo 1',
        status: 'scheduled',
      },
      {
        id: 'shift-live-now',
        sessionId: 'session-1',
        shiftName: 'Ca Đang Thi',
        roomLab: 'Lab 302',
        startTime: '2026-12-06T08:00:00.000Z',
        endTime: '2026-12-06T09:30:00.000Z',
        proctorUserId: 'proctor-1',
        examinerUserId: 'examiner-1',
        proctorName: 'Giám thị 1',
        examinerName: 'Giám khảo 1',
        status: 'in_progress',
      },
    ])
    getShiftAttendance.mockImplementation(async (targetId) => ({
      shiftId: targetId,
      shiftName: targetId === 'shift-live-now' ? 'Ca Đang Thi' : 'Ca Chiều',
      roomLab: targetId === 'shift-live-now' ? 'Lab 302' : 'Lab 301',
      shiftStatus: targetId === 'shift-live-now' ? 'IN_PROGRESS' : 'SCHEDULED',
      startTime: '2026-12-06T08:00:00.000Z',
      endTime: '2026-12-06T09:30:00.000Z',
      totalSeats: 24,
      assignedTicketsCount: 1,
      checkedInCount: 0,
      inProgressCount: 0,
      submittedCount: 0,
      suspendedCount: 0,
      seats: createSeats(24),
    }))

    const currentRoom = render(<ProctorAttendancePage />, { wrapper: BrowserRouter })
    expect(await screen.findByRole('heading', { name: 'Ca Đang Thi' })).toBeInTheDocument()
    expect(getShiftAttendance).toHaveBeenCalledWith('shift-live-now')
    expect(screen.getByRole('link', { name: 'Ca coi thi' })).toHaveAttribute('href', '/proctor')

    currentRoom.unmount()
    window.history.replaceState({}, '', '/proctor/attendance?shiftId=shift-scheduled-later')
    render(<ProctorAttendancePage />, { wrapper: BrowserRouter })
    expect(await screen.findByRole('heading', { name: 'Ca Chiều' })).toBeInTheDocument()
    expect(getShiftAttendance).toHaveBeenCalledWith('shift-scheduled-later')
  })

  it('lets the proctor choose when multiple assigned shifts are active', async () => {
    getShifts.mockResolvedValue([
      {
        id: 'shift-live-1',
        sessionId: 'session-1',
        shiftName: 'Ca phòng A',
        roomLab: 'Lab 201',
        startTime: '2026-12-10T08:00:00.000Z',
        endTime: '2026-12-10T09:30:00.000Z',
        proctorUserId: 'proctor-1',
        examinerUserId: 'examiner-1',
        proctorName: 'Giám thị 1',
        examinerName: 'Giám khảo 1',
        status: 'IN_PROGRESS',
      },
      {
        id: 'shift-live-2',
        sessionId: 'session-1',
        shiftName: 'Ca phòng B',
        roomLab: 'Lab 202',
        startTime: '2026-12-10T08:00:00.000Z',
        endTime: '2026-12-10T09:30:00.000Z',
        proctorUserId: 'proctor-1',
        examinerUserId: 'examiner-1',
        proctorName: 'Giám thị 1',
        examinerName: 'Giám khảo 1',
        status: 'ACTIVE',
      },
    ])
    getShiftAttendance.mockImplementation(async (targetId) => ({
      shiftId: targetId,
      shiftName: targetId === 'shift-live-1' ? 'Ca phòng A' : 'Ca phòng B',
      roomLab: targetId === 'shift-live-1' ? 'Lab 201' : 'Lab 202',
      shiftStatus: 'IN_PROGRESS',
      startTime: '2026-12-10T08:00:00.000Z',
      endTime: '2026-12-10T09:30:00.000Z',
      totalSeats: 0,
      assignedTicketsCount: 0,
      checkedInCount: 0,
      inProgressCount: 0,
      submittedCount: 0,
      suspendedCount: 0,
      seats: [],
    }))

    render(<ProctorAttendancePage />, { wrapper: BrowserRouter })
    expect(await screen.findByRole('heading', { name: 'Chọn ca đang diễn ra' })).toBeInTheDocument()
    expect(getShiftAttendance).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('link', { name: 'Ca phòng B · Lab 202' }))
    expect(await screen.findByRole('heading', { name: 'Ca phòng B' })).toBeInTheDocument()
    expect(getShiftAttendance).toHaveBeenCalledWith('shift-live-2')
  })

  it('distinguishes a checked-in student waiting in the lobby from a student who started the exam', async () => {
    window.history.replaceState({}, '', '/proctor/attendance?shiftId=shift-cap')
    const seats: ProctorSeatItem[] = createSeats(2)
    seats[0] = {
      ...seats[0],
      status: 'IN_PROGRESS',
      isCheckedIn: true,
      checkedInAt: '2026-12-09T07:00:00.000Z',
      examStartedAt: null,
    }
    seats[1] = {
      ...seats[0],
      seatNumber: 2,
      ticketId: 'ticket-2',
      studentId: 'student-2',
      studentCode: 'SE170002',
      fullName: 'Sinh viên đã bắt đầu',
      examStartedAt: '2026-12-09T07:01:00.000Z',
    }
    getShiftAttendance.mockResolvedValue({
      shiftId: 'shift-cap',
      shiftName: 'Ca phân biệt trạng thái',
      roomLab: 'Lab 302',
      shiftStatus: 'IN_PROGRESS',
      startTime: '2026-12-09T07:00:00.000Z',
      endTime: '2026-12-09T08:30:00.000Z',
      totalSeats: 2,
      assignedTicketsCount: 2,
      checkedInCount: 2,
      waitingToStartCount: 1,
      inProgressCount: 1,
      submittedCount: 0,
      suspendedCount: 0,
      seats,
    })

    render(<ProctorAttendancePage />, { wrapper: BrowserRouter })

    const room = await screen.findByRole('region', { name: 'Sơ đồ phòng thi' })
    expect(within(room).getByText('Đã điểm danh')).toBeInTheDocument()
    expect(within(room).getByText('Đang thi')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Đang thi 1' })).toBeInTheDocument()
    const search = within(room).getByRole('searchbox')
    const before = within(room)
      .getAllByRole('button')
      .map((b) => b.textContent)
    const matched = () =>
      within(room)
        .getAllByRole('button')
        .filter((b) => b.dataset.match === 'true')
    fireEvent.click(screen.getByRole('button', { name: 'Đang thi 1' }))
    expect(matched()).toHaveLength(1)
    expect(matched()[0]).toHaveTextContent('SE170002')
    fireEvent.change(search, { target: { value: '#01' } })
    expect(matched()).toHaveLength(0)
    fireEvent.click(screen.getByRole('button', { name: 'Đã điểm danh 1/1' }))
    expect(matched()).toHaveLength(1)
    fireEvent.change(search, { target: { value: 'sinh vien da bat dau' } })
    expect(matched()[0]).toHaveTextContent('SE170002')
    fireEvent.click(screen.getByRole('button', { name: 'Chưa điểm danh 0' }))
    expect(matched()).toHaveLength(0)
    fireEvent.click(screen.getByRole('button', { name: 'Xóa lọc' }))
    expect(matched()).toHaveLength(2)
    fireEvent.change(search, { target: { value: 'no match' } })
    expect(within(room).getByText(/Không tìm thấy ghế/)).toBeInTheDocument()
    expect(
      within(room)
        .getAllByRole('button')
        .filter((b) => b.dataset.match === 'false')
        .map((b) => b.textContent),
    ).toEqual(before)
  })

  it('uses the system dialog to confirm direct identity verification', async () => {
    window.history.replaceState({}, '', '/proctor/attendance?shiftId=shift-cap')
    const seats: ProctorSeatItem[] = createSeats(1)
    seats[0] = {
      ...seats[0],
      directCheckInVerificationStatus: 'PENDING',
      directCheckInVerificationReason: 'Camera không khả dụng',
    }
    getShiftAttendance.mockResolvedValue({
      shiftId: 'shift-cap',
      shiftName: 'Ca đối chiếu trực tiếp',
      roomLab: 'Lab 201',
      shiftStatus: 'IN_PROGRESS',
      startTime: '2026-12-09T07:00:00.000Z',
      endTime: '2026-12-09T08:30:00.000Z',
      totalSeats: 1,
      assignedTicketsCount: 1,
      checkedInCount: 0,
      waitingToStartCount: 0,
      inProgressCount: 0,
      submittedCount: 0,
      suspendedCount: 0,
      seats,
    })
    vi.mocked(proctorService.confirmDirectCheckInVerification).mockResolvedValue({} as never)

    render(<ProctorAttendancePage />, { wrapper: BrowserRouter })

    const room = await screen.findByRole('region', { name: 'Sơ đồ phòng thi' })
    expect(within(room).getByText('Cần đối chiếu')).toBeInTheDocument()
    fireEvent.click(await screen.findByRole('button', { name: 'Xác nhận đã đối chiếu' }))
    const dialog = await screen.findByRole('dialog', { name: 'Xác nhận đối chiếu trực tiếp' })
    expect(
      within(dialog).getByText(/Chỉ xác nhận sau khi đã đối chiếu đúng sinh viên/),
    ).toBeInTheDocument()
    fireEvent.change(within(dialog).getByLabelText('Ghi chú đối chiếu (không bắt buộc)'), {
      target: { value: 'Đã đối chiếu thẻ sinh viên trực tiếp.' },
    })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Xác nhận đã đối chiếu' }))

    await waitFor(() => {
      expect(proctorService.confirmDirectCheckInVerification).toHaveBeenCalledWith(
        'ticket-1',
        'Đã đối chiếu thẻ sinh viên trực tiếp.',
      )
    })
  })

  it('disables attendance buttons and explains why when the shift is already COMPLETED', async () => {
    window.history.replaceState({}, '', '/proctor/attendance?shiftId=shift-24')
    const seats: ProctorSeatItem[] = createSeats(24).map((seat) =>
      seat.seatNumber === 1
        ? { ...seat, status: 'SCHEDULED', isCheckedIn: false, deviceId: null }
        : seat,
    )
    getShiftAttendance.mockResolvedValue({
      shiftId: 'shift-24',
      shiftName: 'Ca đã kết thúc',
      roomLab: 'Lab 202',
      shiftStatus: 'COMPLETED',
      startTime: '2026-11-20T08:00:00.000Z',
      endTime: '2026-11-20T09:30:00.000Z',
      totalSeats: 24,
      assignedTicketsCount: 1,
      checkedInCount: 0,
      inProgressCount: 0,
      submittedCount: 0,
      suspendedCount: 0,
      seats,
    })

    render(<ProctorAttendancePage />, { wrapper: BrowserRouter })
    fireEvent.click(await screen.findByRole('button', { name: /#01/i }))

    expect(screen.getByRole('button', { name: /Có mặt/i })).toBeDisabled()
    expect(screen.getByRole('button', { name: /Báo vắng/i })).toBeDisabled()
    expect(
      screen.getByText('Ca thi đã kết thúc hoặc bị hủy — không thể cập nhật điểm danh.'),
    ).toBeInTheDocument()
  })

  it.each(['LOCKED', 'PUBLISHED'] as const)(
    'disables violation reporting when a checked-in ticket is already %s',
    async (ticketStatus) => {
      window.history.replaceState({}, '', '/proctor/attendance?shiftId=shift-24')
      const seats: ProctorSeatItem[] = createSeats(24).map((seat) =>
        seat.seatNumber === 1 ? { ...seat, status: ticketStatus, isCheckedIn: true } : seat,
      )
      getShiftAttendance.mockResolvedValue({
        shiftId: 'shift-24',
        shiftName: 'Ca đã khóa điểm',
        roomLab: 'Lab 202',
        shiftStatus: 'COMPLETED',
        startTime: '2026-11-20T08:00:00.000Z',
        endTime: '2026-11-20T09:30:00.000Z',
        totalSeats: 24,
        assignedTicketsCount: 1,
        checkedInCount: 1,
        inProgressCount: 0,
        submittedCount: 1,
        suspendedCount: 0,
        seats,
      })

      render(<ProctorAttendancePage />, { wrapper: BrowserRouter })
      fireEvent.click(await screen.findByRole('button', { name: /#01/i }))

      expect(screen.getByRole('button', { name: 'Lập biên bản' })).toBeDisabled()
    },
  )

  it('keeps violation reporting enabled for a SUBMITTED ticket in a COMPLETED shift before lock', async () => {
    window.history.replaceState({}, '', '/proctor/attendance?shiftId=shift-24')
    const seats: ProctorSeatItem[] = createSeats(24).map((seat) =>
      seat.seatNumber === 1 ? { ...seat, status: 'SUBMITTED', isCheckedIn: true } : seat,
    )
    getShiftAttendance.mockResolvedValue({
      shiftId: 'shift-24',
      shiftName: 'Ca vừa kết thúc',
      roomLab: 'Lab 202',
      shiftStatus: 'COMPLETED',
      startTime: '2026-11-20T08:00:00.000Z',
      endTime: '2026-11-20T09:30:00.000Z',
      totalSeats: 24,
      assignedTicketsCount: 1,
      checkedInCount: 1,
      inProgressCount: 0,
      submittedCount: 1,
      suspendedCount: 0,
      seats,
    })

    render(<ProctorAttendancePage />, { wrapper: BrowserRouter })
    fireEvent.click(await screen.findByRole('button', { name: /#01/i }))

    expect(screen.getByRole('button', { name: 'Lập biên bản' })).toBeEnabled()
  })

  it('shows Hoàn tác điểm danh for IN_PROGRESS unbound ticket without examStartedAt and hides it when deviceId is bound', async () => {
    window.history.replaceState({}, '', '/proctor/attendance?shiftId=shift-24')
    const seats: ProctorSeatItem[] = createSeats(24).map((seat) => {
      if (seat.seatNumber === 1) {
        return {
          ...seat,
          status: 'IN_PROGRESS',
          isCheckedIn: true,
          deviceId: null,
          examStartedAt: null,
          submittedAt: null,
          deviceUnlockCount: 0,
        }
      }
      if (seat.seatNumber === 2) {
        return {
          ...seat,
          ticketId: 'ticket-2',
          studentId: 'student-2',
          studentCode: 'SE180002',
          fullName: 'Sinh viên 2',
          isOccupied: true,
          status: 'IN_PROGRESS',
          isCheckedIn: true,
          deviceId: 'BYOD-BOUND-002',
          examStartedAt: null,
          submittedAt: null,
          deviceUnlockCount: 0,
        }
      }
      return seat
    })
    getShiftAttendance.mockResolvedValue({
      shiftId: 'shift-24',
      shiftName: 'Ca đang thi',
      roomLab: 'Lab 202',
      shiftStatus: 'IN_PROGRESS',
      startTime: '2026-11-20T08:00:00.000Z',
      endTime: '2026-11-20T09:30:00.000Z',
      totalSeats: 24,
      assignedTicketsCount: 2,
      checkedInCount: 2,
      inProgressCount: 2,
      submittedCount: 0,
      suspendedCount: 0,
      seats,
    })
    updateTicketAttendance.mockResolvedValueOnce({
      ticketId: 'ticket-1',
      shiftId: 'shift-24',
      studentId: 'student-1',
      studentCode: 'SE170001',
      fullName: 'Nguyễn Văn A',
      seatNumber: 1,
      ipAddress: null,
      status: 'SCHEDULED',
      isSuspended: false,
      suspensionReason: null,
      updatedAt: '2026-11-20T08:05:00.000Z',
    })

    render(<ProctorAttendancePage />, { wrapper: BrowserRouter })
    fireEvent.click(await screen.findByRole('button', { name: /#01/i }))
    const undoBtn = screen.getByRole('button', { name: /Hoàn tác điểm danh/i })
    expect(undoBtn).toBeEnabled()
    fireEvent.click(undoBtn)
    await waitFor(() => {
      expect(updateTicketAttendance).toHaveBeenCalledWith(
        'ticket-1',
        expect.objectContaining({ isPresent: false }),
      )
    })

    fireEvent.click(screen.getByRole('button', { name: /#02/i }))
    expect(screen.queryByRole('button', { name: /Hoàn tác điểm danh/i })).not.toBeInTheDocument()
  })

  it('disables Xác nhận đã đối chiếu when shift is COMPLETED or ticket is SUBMITTED', async () => {
    window.history.replaceState({}, '', '/proctor/attendance?shiftId=shift-24')
    const seats: ProctorSeatItem[] = createSeats(24).map((seat) =>
      seat.seatNumber === 1
        ? {
            ...seat,
            status: 'SUBMITTED',
            isCheckedIn: true,
            directCheckInVerificationStatus: 'PENDING',
            directCheckInVerificationReason: 'Camera không khả dụng',
          }
        : seat,
    )
    getShiftAttendance.mockResolvedValue({
      shiftId: 'shift-24',
      shiftName: 'Ca đã kết thúc',
      roomLab: 'Lab 202',
      shiftStatus: 'COMPLETED',
      startTime: '2026-11-20T08:00:00.000Z',
      endTime: '2026-11-20T09:30:00.000Z',
      totalSeats: 24,
      assignedTicketsCount: 1,
      checkedInCount: 1,
      inProgressCount: 0,
      submittedCount: 1,
      suspendedCount: 0,
      seats,
    })

    render(<ProctorAttendancePage />, { wrapper: BrowserRouter })
    fireEvent.click(await screen.findByRole('button', { name: /#01/i }))
    expect(screen.getByRole('button', { name: /Xác nhận đã đối chiếu/i })).toBeDisabled()
  })

  it.each([
    { role: 'examination_officer', expectOfficer: true },
    { role: 'ExaminationOfficer', expectOfficer: true },
    { role: 'proctor', expectOfficer: false },
  ])(
    'B7: passes normalized officer=$expectOfficer to ExamRecoveryPanel when user.role is "$role"',
    async ({ role, expectOfficer }) => {
      const toastInfoSpy = vi.spyOn(toast, 'info')
      window.history.replaceState({}, '', '/proctor/attendance?shiftId=shift-b7')
      mockUseAuth.mockReturnValue({
        user: {
          id: 'actor-b7',
          email: 'actor@fpt.edu.vn',
          fullName: 'Người dùng kiểm thử',
          role,
        },
        isAuthenticated: true,
      } as never)
      getShiftAttendance.mockResolvedValue({
        shiftId: 'shift-b7',
        shiftName: 'Ca kiểm thử B7',
        roomLab: 'Lab 205',
        shiftStatus: 'IN_PROGRESS',
        startTime: '2026-11-20T08:00:00.000Z',
        endTime: '2026-11-20T09:30:00.000Z',
        totalSeats: 1,
        assignedTicketsCount: 1,
        checkedInCount: 1,
        inProgressCount: 1,
        submittedCount: 0,
        suspendedCount: 0,
        seats: [{ ...createSeats(1)[0], status: 'IN_PROGRESS', isCheckedIn: true }],
      })
      mockReadRecovery
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([
          {
            ticketId: 'ticket-1',
            seatNumber: 1,
            studentId: 'student-1',
            status: 'IN_PROGRESS',
            resumeState: 'HOLD',
            pendingCount: 0,
            lastSyncAt: '2026-11-20T08:15:00.000Z',
            incidents: [
              {
                id: 'inc-forwarded-1',
                kind: 'SESSION_INTERRUPTED',
                detectedAt: '2026-11-20T08:14:00.000Z',
                reportedAt: '2026-11-20T08:14:10.000Z',
                status: 'FORWARDED',
                history: [
                  {
                    actorId: 'proctor-1',
                    at: '2026-11-20T08:14:20.000Z',
                    reason: 'Mất kết nối mạng phòng thi',
                    action: 'FORWARD',
                  },
                ],
              },
            ],
          },
        ])

      render(<ProctorAttendancePage />, { wrapper: BrowserRouter })
      await waitFor(() => expect(mockReadRecovery).toHaveBeenCalledTimes(1))

      fireEvent.click(screen.getByRole('button', { name: /Làm mới/i }))
      await waitFor(() => expect(mockReadRecovery).toHaveBeenCalledTimes(2))

      if (expectOfficer) {
        await waitFor(() =>
          expect(toastInfoSpy).toHaveBeenCalledWith('Có yêu cầu mới từ Giám thị.'),
        )
      } else {
        expect(toastInfoSpy).not.toHaveBeenCalledWith('Có yêu cầu mới từ Giám thị.')
      }
      toastInfoSpy.mockRestore()
    },
  )
})
