import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { BrowserRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ProctorAttendancePage } from '../ProctorAttendancePage'
import { proctorService } from '@/services/proctor.service'
import { officialExamService } from '@/services/officialExam.service'
import type { ProctorSeatItem } from '@/types/proctor.types'
import { useAuth } from '@/hooks/useAuth'
import { useAntiCheatHub } from '@/hooks/useAntiCheatHub'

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
const getShifts = vi.mocked(officialExamService.getShifts)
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
      reconnectVersion: 0,
      lastError: null,
      clearAlerts: vi.fn(),
    })
  })

  it.each([24, 30, 40])(
    'opens the assigned room and renders %i seats, device details and live alerts',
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
      expect(await screen.findByText('PRN231-FA26-01')).toBeInTheDocument()
      expect(screen.queryByText(/BANK-ABCDEF1234567890/)).not.toBeInTheDocument()
      expect(screen.getByText('BYOD-WIN-01')).toBeInTheDocument()
      expect(within(seats).getByText('VP: 2')).toBeInTheDocument()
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
    expect(await screen.findByRole('heading', { name: 'Ca sáng Lab 201' })).toBeInTheDocument()
    expect(getShifts).toHaveBeenCalledTimes(2)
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
      startTime: '2026-11-20T10:00:00.000Z',
      endTime: '2026-11-20T11:30:00.000Z',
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
    expect(screen.getByRole('button', { name: 'Báo cáo vi phạm' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Đổi ghế/i })).not.toBeInTheDocument()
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
    expect(screen.queryByRole('button', { name: 'Báo cáo vi phạm' })).not.toBeInTheDocument()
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

  it('supports lowercase proctor role, seat search/filtering, and unread-alert quick jump', async () => {
    window.history.replaceState({}, '', '/proctor/attendance?shiftId=shift-cap')
    mockUseAuth.mockReturnValue({
      user: {
        id: 'proctor-1',
        email: 'proctor@fpt.edu.vn',
        fullName: 'Giám thị 1',
        role: 'proctor',
      },
      isAuthenticated: true,
    } as never)

    const seats: ProctorSeatItem[] = createSeats(24).map((seat) =>
      seat.seatNumber === 2
        ? {
            ...seat,
            isOccupied: true,
            ticketId: 'ticket-2',
            studentId: 'student-2',
            studentCode: 'SE170002',
            fullName: 'Trần Thị B',
            status: 'IN_PROGRESS',
            isCheckedIn: true,
            examCode: 'PRN231-FA26-02',
          }
        : seat,
    )

    getShiftAttendance.mockResolvedValue({
      shiftId: 'shift-cap',
      shiftName: 'Ca sáng Lab 201',
      roomLab: 'Lab 201',
      shiftStatus: 'IN_PROGRESS',
      startTime: '2026-11-20T08:00:00.000Z',
      endTime: '2026-11-20T09:30:00.000Z',
      totalSeats: 24,
      assignedTicketsCount: 2,
      checkedInCount: 1,
      inProgressCount: 1,
      submittedCount: 0,
      suspendedCount: 0,
      seats,
    })

    render(<ProctorAttendancePage />, { wrapper: BrowserRouter })

    expect(await screen.findByRole('button', { name: /Có mặt/i })).toBeEnabled()
    expect(screen.getByRole('button', { name: /Báo vắng/i })).toBeEnabled()

    // Filter to checked-in seats only -> hides seat #01 from grid, keeps seat #02
    fireEvent.click(screen.getByRole('tab', { name: /Đã điểm danh/i }))
    const seatsRegion = screen.getByRole('region', { name: 'Sơ đồ phòng thi' })
    expect(within(seatsRegion).getByRole('button', { name: /#02/i })).toBeInTheDocument()
    expect(within(seatsRegion).queryByRole('button', { name: /#01/i })).not.toBeInTheDocument()

    // Search by student code
    fireEvent.click(screen.getByRole('tab', { name: /Tất cả/i }))
    const searchInput = screen.getByLabelText('Tìm ghế, MSSV hoặc họ tên')
    fireEvent.change(searchInput, { target: { value: 'SE170002' } })
    expect(within(seatsRegion).getByRole('button', { name: /#02/i })).toBeInTheDocument()
    expect(within(seatsRegion).queryByRole('button', { name: /#01/i })).not.toBeInTheDocument()

    // Click unread-alert quick jump for seat 1 -> resets filter & selects seat 1
    fireEvent.click(screen.getByRole('button', { name: /Ghế 1 · SE170001/i }))
    expect(within(seatsRegion).getByRole('button', { name: /#01/i })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Ghế 1 · SE170001/i })).not.toBeInTheDocument()
  })

  it('submits attendance with double-click lock, validates < 5 chars violation details, and resets draft across seat switches', async () => {
    window.history.replaceState({}, '', '/proctor/attendance?shiftId=shift-cap')
    const updateTicketAttendance = vi.mocked(proctorService.updateTicketAttendance)
    const recordViolation = vi.mocked(proctorService.recordViolation)

    const deferredAttendance: { resolve?: () => void } = {}
    updateTicketAttendance.mockImplementation(
      () =>
        new Promise((resolve) => {
          deferredAttendance.resolve = () =>
            resolve({
              ticketId: 'ticket-1',
              shiftId: 'shift-cap',
              studentId: 'student-1',
              studentCode: 'SE170001',
              fullName: 'Nguyễn Văn A',
              seatNumber: 1,
              ipAddress: null,
              status: 'IN_PROGRESS',
              isSuspended: false,
              suspensionReason: null,
              updatedAt: '2026-11-20T08:05:00.000Z',
            })
        }),
    )

    const baseSeats: ProctorSeatItem[] = createSeats(24).map((seat) =>
      seat.seatNumber === 2
        ? {
            ...seat,
            isOccupied: true,
            ticketId: 'ticket-2',
            studentId: 'student-2',
            studentCode: 'SE170002',
            fullName: 'Trần Thị B',
            status: 'IN_PROGRESS',
            isCheckedIn: true,
            examCode: 'PRN231-FA26-02',
          }
        : seat,
    )

    const checkedInSeats = baseSeats.map((seat) =>
      seat.seatNumber === 1 ? { ...seat, isCheckedIn: true, status: 'IN_PROGRESS' } : seat,
    )

    getShiftAttendance
      .mockResolvedValueOnce({
        shiftId: 'shift-cap',
        shiftName: 'Ca sáng Lab 201',
        roomLab: 'Lab 201',
        shiftStatus: 'IN_PROGRESS',
        startTime: '2026-11-20T08:00:00.000Z',
        endTime: '2026-11-20T09:30:00.000Z',
        totalSeats: 24,
        assignedTicketsCount: 2,
        checkedInCount: 1,
        inProgressCount: 1,
        submittedCount: 0,
        suspendedCount: 0,
        seats: baseSeats,
      })
      .mockResolvedValueOnce({
        shiftId: 'shift-cap',
        shiftName: 'Ca sáng Lab 201',
        roomLab: 'Lab 201',
        shiftStatus: 'IN_PROGRESS',
        startTime: '2026-11-20T08:00:00.000Z',
        endTime: '2026-11-20T09:30:00.000Z',
        totalSeats: 24,
        assignedTicketsCount: 2,
        checkedInCount: 2,
        inProgressCount: 2,
        submittedCount: 0,
        suspendedCount: 0,
        seats: checkedInSeats,
      })

    render(<ProctorAttendancePage />, { wrapper: BrowserRouter })

    const presentBtn = await screen.findByRole('button', { name: /Có mặt/i })
    fireEvent.click(presentBtn)
    fireEvent.click(presentBtn)
    expect(updateTicketAttendance).toHaveBeenCalledTimes(1)
    expect(updateTicketAttendance).toHaveBeenCalledWith('ticket-1', { isPresent: true })

    deferredAttendance.resolve?.()
    const reportBtn = await screen.findByRole('button', { name: 'Báo cáo vi phạm' })

    // Open violation modal, submit < 5 chars -> validation error, no API call
    fireEvent.click(reportBtn)
    const textarea = screen.getByPlaceholderText('Mô tả hành vi vi phạm trong phòng thi...')
    fireEvent.change(textarea, { target: { value: 'abc' } })
    fireEvent.click(screen.getByRole('button', { name: /Gửi biên bản/i }))
    expect(
      await screen.findByText('Chi tiết biên bản vi phạm cần ít nhất 5 ký tự.'),
    ).toBeInTheDocument()
    expect(recordViolation).not.toHaveBeenCalled()

    // Cancel modal and switch to seat #02 -> draft MUST be cleared
    fireEvent.click(screen.getByRole('button', { name: 'Hủy' }))
    fireEvent.click(screen.getByRole('button', { name: /#02/i }))
    fireEvent.click(screen.getByRole('button', { name: 'Báo cáo vi phạm' }))
    expect(
      screen.getByPlaceholderText('Mô tả hành vi vi phạm trong phòng thi...'),
    ).toHaveValue('')
  })

  it('blocks unauthorized roles and renders empty state for a room with 0 seats', async () => {
    mockUseAuth.mockReturnValue({
      user: {
        id: 'stu-1',
        email: 'stu@fpt.edu.vn',
        fullName: 'Sinh viên 1',
        role: 'Student',
      },
      isAuthenticated: true,
    } as never)

    const unauthorized = render(<ProctorAttendancePage />, { wrapper: BrowserRouter })
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Chỉ Giám thị được phân công và Khảo thí được truy cập ca thi.',
    )
    unauthorized.unmount()

    window.history.replaceState({}, '', '/proctor/attendance?shiftId=shift-empty')
    mockUseAuth.mockReturnValue({
      user: {
        id: 'proctor-1',
        email: 'proctor@fpt.edu.vn',
        fullName: 'Giám thị 1',
        role: 'Proctor',
      },
      isAuthenticated: true,
    } as never)
    getShiftAttendance.mockResolvedValueOnce({
      shiftId: 'shift-empty',
      shiftName: 'Ca Trống',
      roomLab: 'Lab 205',
      shiftStatus: 'SCHEDULED',
      startTime: '2026-11-20T08:00:00.000Z',
      endTime: '2026-11-20T09:30:00.000Z',
      totalSeats: 0,
      assignedTicketsCount: 0,
      checkedInCount: 0,
      inProgressCount: 0,
      submittedCount: 0,
      suspendedCount: 0,
      seats: [],
    })

    render(<ProctorAttendancePage />, { wrapper: BrowserRouter })
    expect(await screen.findByText('Chưa có thí sinh được xếp ghế')).toBeInTheDocument()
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
    expect(within(room).getByText('Đang chờ bắt đầu')).toBeInTheDocument()
    expect(within(room).getByText('Đang làm bài')).toBeInTheDocument()
    expect(screen.getByText((_, element) => element?.textContent === 'Đang chờ 1')).toBeInTheDocument()
    expect(screen.getByText((_, element) => element?.textContent === 'Đang làm bài 1')).toBeInTheDocument()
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
    expect(within(dialog).getByText(/Chỉ xác nhận sau khi đã đối chiếu đúng sinh viên/)).toBeInTheDocument()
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

  it('guards direct verification against double-click, disables it for ExaminationOfficer, and renders CONFIRMED audit note', async () => {
    window.history.replaceState({}, '', '/proctor/attendance?shiftId=shift-cap')
    const confirmMock = vi.mocked(proctorService.confirmDirectCheckInVerification)
    const deferred: { resolve?: () => void } = {}
    confirmMock.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          deferred.resolve = () => resolve({} as never)
        }),
    )

    const pendingSeats: ProctorSeatItem[] = createSeats(1)
    pendingSeats[0] = {
      ...pendingSeats[0],
      directCheckInVerificationStatus: 'PENDING',
      directCheckInVerificationReason: 'Camera không khả dụng',
    }
    const confirmedSeats: ProctorSeatItem[] = createSeats(1)
    confirmedSeats[0] = {
      ...confirmedSeats[0],
      directCheckInVerificationStatus: 'CONFIRMED',
      directCheckInVerificationConfirmedAtUtc: '2026-12-09T07:05:00.000Z',
      directCheckInVerificationNote: 'Đã kiểm tra CCCD bản gốc',
    }

    getShiftAttendance
      .mockResolvedValueOnce({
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
        seats: pendingSeats,
      })
      .mockResolvedValueOnce({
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
        seats: confirmedSeats,
      })

    const proctorView = render(<ProctorAttendancePage />, { wrapper: BrowserRouter })
    fireEvent.click(await screen.findByRole('button', { name: 'Xác nhận đã đối chiếu' }))
    const dialog = await screen.findByRole('dialog', { name: 'Xác nhận đối chiếu trực tiếp' })
    const confirmBtn = within(dialog).getByRole('button', { name: 'Xác nhận đã đối chiếu' })
    fireEvent.click(confirmBtn)
    fireEvent.click(confirmBtn)
    expect(confirmMock).toHaveBeenCalledTimes(1)

    deferred.resolve?.()
    expect(await screen.findByText(/Đã kiểm tra CCCD bản gốc/)).toBeInTheDocument()
    proctorView.unmount()

    // ExaminationOfficer sees PENDING status read-only (button disabled)
    mockUseAuth.mockReturnValue({
      user: {
        id: 'eo-1',
        email: 'eo@fpt.edu.vn',
        fullName: 'Khảo thí',
        role: 'ExaminationOfficer',
      },
      isAuthenticated: true,
    } as never)
    getShiftAttendance.mockResolvedValueOnce({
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
      seats: pendingSeats,
    })

    render(<ProctorAttendancePage />, { wrapper: BrowserRouter })
    expect(await screen.findByRole('button', { name: 'Xác nhận đã đối chiếu' })).toBeDisabled()
  })
})
