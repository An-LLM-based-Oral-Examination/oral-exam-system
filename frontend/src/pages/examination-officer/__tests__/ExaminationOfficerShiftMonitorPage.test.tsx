import { Link, MemoryRouter, Route, Routes } from 'react-router-dom'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ExaminationOfficerShiftMonitorPage } from '../ExaminationOfficerShiftMonitorPage'
import { proctorService } from '@/services/proctor.service'
import { officialExamService } from '@/services/officialExam.service'
import type { ShiftAttendanceMonitor } from '@/types/proctor.types'

vi.mock('@/services/examRecovery.service', () => ({ readRecovery: async () => [] }))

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
    getKioskEnvironmentPolicy: vi.fn(),
    updateShiftStatus: vi.fn(),
    unlockTicketDevice: vi.fn(),
    issueEmergencyExitChallenge: vi.fn(),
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
    vi.mocked(officialExamService.getKioskEnvironmentPolicy).mockRejectedValue(
      new Error('Unavailable'),
    )
  })

  it('hides the previous shift policy immediately when navigating to a shift whose policy is still pending', async () => {
    vi.mocked(proctorService.getShiftAttendance).mockResolvedValue({
      shiftId: 'shift-first',
      shiftName: 'Ca đầu',
      roomLab: 'Lab 101',
      startTime: '2026-12-13T08:00:00.000Z',
      endTime: '2026-12-13T09:30:00.000Z',
      shiftStatus: 'in_progress',
      seats: [],
      totalSeats: 0,
      assignedTicketsCount: 0,
      checkedInCount: 0,
      inProgressCount: 0,
      submittedCount: 0,
      suspendedCount: 0,
    })
    const getPolicy = vi.mocked(officialExamService.getKioskEnvironmentPolicy)
    getPolicy
      .mockResolvedValueOnce({
        shiftId: 'shift-first',
        allowMultipleDisplays: true,
        enforceUniqueDevice: false,
        enableKeyboardLockdown: false,
        enableFocusMonitoring: false,
        checkInPhotoPolicy: 'DISABLED',
        policyVersion: 77,
      })
      .mockImplementationOnce(() => new Promise(() => {}))
    render(
      <MemoryRouter initialEntries={['/examination-officer/monitor/shift-first']}>
        <Link to="/examination-officer/monitor/shift-next">Chuyển ca</Link>
        <Routes>
          <Route
            path="/examination-officer/monitor/:shiftId"
            element={<ExaminationOfficerShiftMonitorPage />}
          />
        </Routes>
      </MemoryRouter>,
    )
    const trigger = await screen.findByRole('button', { name: 'Hồ sơ & Nhật ký ca' })
    expect(screen.queryByText('Cấu hình chung')).not.toBeInTheDocument()
    fireEvent.click(trigger)
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('Cấu hình chung')).toBeInTheDocument()
    fireEvent.keyDown(document, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(trigger).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(trigger)
    expect(await screen.findByText('Phiên bản cấu hình: 77')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('link', { name: 'Chuyển ca' }))
    expect(screen.queryByText('Phiên bản cấu hình: 77')).not.toBeInTheDocument()
    expect(screen.queryByText('Không yêu cầu ảnh')).not.toBeInTheDocument()
    await waitFor(() => expect(getPolicy).toHaveBeenLastCalledWith('shift-next'))
    expect(screen.queryByText('Phiên bản cấu hình: 77')).not.toBeInTheDocument()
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
    fireEvent.click(screen.getByRole('button', { name: 'Xem ghế 1' }))
    const unlockButtons = screen.getAllByRole('button', { name: 'Mở khóa máy' })
    const drawer = screen.getByRole('complementary', { name: 'Chi tiết ghế đang chọn' })
    expect(within(drawer).queryByText(/Cảnh báo phòng/)).not.toBeInTheDocument()
    fireEvent.click(within(drawer).getByRole('button', { name: /^Cảnh báo/ }))
    expect(within(drawer).queryByText('Thao tác kỷ luật')).not.toBeInTheDocument()
    fireEvent.click(within(drawer).getByRole('button', { name: 'Lịch sử' }))
    fireEvent.click(within(drawer).getByRole('button', { name: 'Tổng quan' }))
    fireEvent.click(within(drawer).getByText('Thao tác kỷ luật'))
    const suspendButtons = screen.getAllByRole('button', { name: 'Đình chỉ thi' })

    // Chỉ có đúng ghế #01 (LOCKED & !isSuspended & !isLocked) mở 2 nút này
    let inspector = screen.getByRole('complementary', { name: 'Chi tiết ghế đang chọn' })
    expect(within(inspector).getByText('SV Auto Lock')).toBeInTheDocument()
    expect(unlockButtons).toHaveLength(1)
    expect(suspendButtons).toHaveLength(1)
    await waitFor(() => expect(unlockButtons[0]).toBeEnabled())
    expect(suspendButtons[0]).toBeEnabled()

    // Ghế #02 (isSuspended=true) bị chặn cả Mở khóa máy và Đình chỉ thi
    fireEvent.click(screen.getByLabelText('Đóng bảng chi tiết'))
    fireEvent.click(screen.getByRole('button', { name: 'Xem ghế 2' }))
    inspector = await screen.findByRole('complementary', { name: 'Chi tiết ghế đang chọn' })
    expect(await within(inspector).findByText('SV Đã Đình Chỉ')).toBeInTheDocument()
    expect(within(inspector).queryByRole('button', { name: 'Mở khóa máy' })).not.toBeInTheDocument()
    expect(
      within(inspector).queryByRole('button', { name: 'Đình chỉ thi' }),
    ).not.toBeInTheDocument()

    // Ghế #03 (SUBMITTED) bị chặn cả Mở khóa máy và Đình chỉ thi
    fireEvent.click(screen.getByLabelText('Đóng bảng chi tiết'))
    fireEvent.click(screen.getByRole('button', { name: 'Xem ghế 3' }))
    inspector = await screen.findByRole('complementary', { name: 'Chi tiết ghế đang chọn' })
    expect(await within(inspector).findByText('SV Đã Nộp')).toBeInTheDocument()
    expect(within(inspector).queryByRole('button', { name: 'Mở khóa máy' })).not.toBeInTheDocument()
    expect(
      within(inspector).queryByRole('button', { name: 'Đình chỉ thi' }),
    ).not.toBeInTheDocument()

    // Ghế #04 (isLocked=true) bị chặn cả Mở khóa máy và Đình chỉ thi
    fireEvent.click(screen.getByLabelText('Đóng bảng chi tiết'))
    fireEvent.click(screen.getByRole('button', { name: 'Xem ghế 4' }))
    inspector = await screen.findByRole('complementary', { name: 'Chi tiết ghế đang chọn' })
    expect(await within(inspector).findByText('SV Đã Khóa Điểm')).toBeInTheDocument()
    expect(within(inspector).queryByRole('button', { name: 'Mở khóa máy' })).not.toBeInTheDocument()
    expect(
      within(inspector).queryByRole('button', { name: 'Đình chỉ thi' }),
    ).not.toBeInTheDocument()
  })

  it('issues one-time Kiosk emergency exit challenge with reason validation, countdown, and copy button', async () => {
    vi.mocked(proctorService.getShiftAttendance).mockResolvedValue({
      shiftId: 'shift-mon-2',
      shiftName: 'Ca Giám Sát Kiosk',
      roomLab: 'LAB-202',
      shiftStatus: 'in_progress',
      startTime: '2026-11-20T08:00:00.000Z',
      endTime: '2026-11-20T09:30:00.000Z',
      totalSeats: 24,
      assignedTicketsCount: 1,
      checkedInCount: 1,
      inProgressCount: 1,
      submittedCount: 0,
      suspendedCount: 0,
      seats: [
        {
          seatNumber: 1,
          ticketId: 'ticket-kiosk-1',
          studentId: 'stu-1',
          studentCode: 'SE180999',
          fullName: 'Nguyễn Minh Khôi',
          isOccupied: true,
          isCheckedIn: true,
          status: 'IN_PROGRESS',
          isSuspended: false,
          suspensionReason: null,
          ipAddress: null,
          checkedInAt: '2026-11-20T08:01:00.000Z',
          submittedAt: null,
          deviceId: 'WIN-BYOD-99',
          examCode: 'PRN231-FA26-999',
          deviceUnlockCount: 0,
          violationCount: 0,
        },
      ],
    })
    const expiresAtUtc = new Date(Date.now() + 120_000).toISOString()
    vi.mocked(officialExamService.issueEmergencyExitChallenge).mockResolvedValue({
      challengeId: 'ch-1',
      ticketId: 'ticket-kiosk-1',
      challenge: 'ABCDEF0123456789ABCDEF0123456789',
      expiresAtUtc,
    })

    render(
      <MemoryRouter initialEntries={['/examination-officer/monitor/shift-mon-2']}>
        <Routes>
          <Route
            path="/examination-officer/monitor/:shiftId"
            element={<ExaminationOfficerShiftMonitorPage />}
          />
        </Routes>
      </MemoryRouter>,
    )

    expect(await screen.findByText('SE180999')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Xem ghế 1' }))
    fireEvent.click(screen.getByRole('button', { name: /Cấp mã thoát khẩn cấp/i }))

    const dialog = await screen.findByRole('dialog', { name: /Cấp mã thoát khẩn cấp Kiosk/i })
    fireEvent.change(within(dialog).getByLabelText(/Lý do cấp mã thoát khẩn cấp/i), {
      target: { value: 'Ngắn quá' },
    })
    fireEvent.click(within(dialog).getByRole('button', { name: /Cấp mã thoát khẩn cấp/i }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(/ít nhất 10 ký tự/i)
    expect(officialExamService.issueEmergencyExitChallenge).not.toHaveBeenCalled()

    fireEvent.change(within(dialog).getByLabelText(/Lý do cấp mã thoát khẩn cấp/i), {
      target: { value: 'Thiết bị micro bị treo cần thoát Kiosk khẩn cấp để kiểm tra.' },
    })
    fireEvent.click(within(dialog).getByRole('button', { name: /Cấp mã thoát khẩn cấp/i }))

    await waitFor(() =>
      expect(officialExamService.issueEmergencyExitChallenge).toHaveBeenCalledWith(
        'ticket-kiosk-1',
        'Thiết bị micro bị treo cần thoát Kiosk khẩn cấp để kiểm tra.',
      ),
    )
    expect(await within(dialog).findByTestId('emergency-exit-challenge-code')).toHaveTextContent(
      'ABCDEF0123456789ABCDEF0123456789',
    )
    expect(within(dialog).getByRole('timer')).toHaveTextContent(/Còn 0[12]:\d{2}/)
    expect(within(dialog).getByRole('button', { name: /Sao chép mã/i })).toBeEnabled()
  })

  it('switches the right-side Seat Inspector panel when clicking another seat on the 24-seat grid', async () => {
    vi.mocked(proctorService.getShiftAttendance).mockResolvedValue({
      shiftId: 'shift-mon-3',
      shiftName: 'Ca Master Detail',
      roomLab: 'LAB-303',
      shiftStatus: 'in_progress',
      startTime: '2026-11-20T08:00:00.000Z',
      endTime: '2026-11-20T09:30:00.000Z',
      totalSeats: 24,
      assignedTicketsCount: 2,
      checkedInCount: 2,
      inProgressCount: 1,
      submittedCount: 1,
      suspendedCount: 0,
      seats: [
        {
          seatNumber: 1,
          ticketId: 'ticket-auto-1',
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
          seatNumber: 3,
          ticketId: 'ticket-sub-3',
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
      ],
    })

    render(
      <MemoryRouter initialEntries={['/examination-officer/monitor/shift-mon-3']}>
        <Routes>
          <Route
            path="/examination-officer/monitor/:shiftId"
            element={<ExaminationOfficerShiftMonitorPage />}
          />
        </Routes>
      </MemoryRouter>,
    )

    fireEvent.click(await screen.findByRole('button', { name: 'Xem ghế 1' }))
    let inspector = await screen.findByRole('complementary', { name: 'Chi tiết ghế đang chọn' })
    await waitFor(() => expect(within(inspector).getByText('SV Auto Lock')).toBeInTheDocument())
    await waitFor(() =>
      expect(within(inspector).getByRole('button', { name: 'Mở khóa máy' })).toBeEnabled(),
    )

    // Chọn ghế #03 (SE170003 - Đã nộp bài) trên lưới ghế
    fireEvent.click(screen.getByLabelText('Đóng bảng chi tiết'))
    fireEvent.click(screen.getByRole('button', { name: 'Xem ghế 3' }))
    inspector = await screen.findByRole('complementary', { name: 'Chi tiết ghế đang chọn' })

    expect(await within(inspector).findByText('SV Đã Nộp')).toBeInTheDocument()
    expect(within(inspector).queryByRole('button', { name: 'Mở khóa máy' })).not.toBeInTheDocument()

    // Khi lọc "Đang thi" cho ra 0 ghế, Inspector phải hiển thị trạng thái trống thay vì rơi về ghế ngoài bộ lọc
    fireEvent.click(screen.getByLabelText('Đóng bảng chi tiết'))
    fireEvent.click(screen.getByRole('button', { name: 'Đang thi 0' }))
    expect(screen.getByText('Không tìm thấy sinh viên phù hợp')).toBeInTheDocument()
    expect(screen.queryByText('SV Đã Nộp')).not.toBeInTheDocument()
    expect(
      within(inspector).queryByRole('button', { name: 'Đình chỉ thi' }),
    ).not.toBeInTheDocument()
  })

  it('distinguishes hard-locked LOCKED seats (Đã chốt điểm) from Kiosk auto-locked (Kiosk tự khóa) and suspended (Đình chỉ)', async () => {
    vi.mocked(proctorService.getShiftAttendance).mockResolvedValue({
      shiftId: 'shift-mon-4',
      shiftName: 'Ca Phân Nhãn',
      roomLab: 'LAB-404',
      shiftStatus: 'completed',
      startTime: '2026-11-20T08:00:00.000Z',
      endTime: '2026-11-20T09:30:00.000Z',
      totalSeats: 24,
      assignedTicketsCount: 2,
      checkedInCount: 2,
      inProgressCount: 0,
      submittedCount: 2,
      suspendedCount: 0,
      seats: [
        {
          seatNumber: 1,
          ticketId: 'ticket-final-1',
          studentId: 'stu-1',
          studentCode: 'SE171001',
          fullName: 'SV Đã Chốt',
          isOccupied: true,
          isCheckedIn: true,
          status: 'LOCKED',
          isLocked: true,
          isSuspended: false,
          suspensionReason: null,
          ipAddress: null,
          checkedInAt: null,
          submittedAt: '2026-11-20T09:00:00.000Z',
          deviceId: 'DEVICE-1',
          deviceUnlockCount: 0,
          violationCount: 0,
        } as ShiftAttendanceMonitor['seats'][number],
        {
          seatNumber: 2,
          ticketId: 'ticket-kiosk-2',
          studentId: 'stu-2',
          studentCode: 'SE171002',
          fullName: 'SV Kiosk Khóa',
          isOccupied: true,
          isCheckedIn: true,
          status: 'LOCKED',
          isLocked: false,
          isSuspended: false,
          suspensionReason: null,
          ipAddress: null,
          checkedInAt: null,
          submittedAt: null,
          deviceId: 'DEVICE-2',
          deviceUnlockCount: 0,
          violationCount: 4,
        } as ShiftAttendanceMonitor['seats'][number],
      ],
    })

    render(
      <MemoryRouter initialEntries={['/examination-officer/monitor/shift-mon-4']}>
        <Routes>
          <Route
            path="/examination-officer/monitor/:shiftId"
            element={<ExaminationOfficerShiftMonitorPage />}
          />
        </Routes>
      </MemoryRouter>,
    )

    fireEvent.click(await screen.findByRole('button', { name: 'Sơ đồ ghế' }))
    const seatFinal = await screen.findByRole('button', { name: /SE171001/ })
    expect(seatFinal).toHaveTextContent('Đã chốt điểm')
    expect(seatFinal).not.toHaveTextContent('Đình chỉ')

    const seatKiosk = screen.getByRole('button', { name: /SE171002/ })
    expect(seatKiosk).toHaveTextContent('Kiosk tự khóa')
    expect(seatKiosk).not.toHaveTextContent('Đình chỉ')
  })

  it('shows error alert when getShiftAttendance fails even if other calls succeed', async () => {
    vi.mocked(proctorService.getShiftAttendance).mockRejectedValue(new Error('Attendance API down'))

    render(
      <MemoryRouter initialEntries={['/examination-officer/monitor/shift-mon-err']}>
        <Routes>
          <Route
            path="/examination-officer/monitor/:shiftId"
            element={<ExaminationOfficerShiftMonitorPage />}
          />
        </Routes>
      </MemoryRouter>,
    )

    expect(await screen.findByRole('alert')).toBeInTheDocument()
  })
})
