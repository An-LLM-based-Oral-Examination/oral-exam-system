import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { RoomStudentsModal } from '../RoomStudentsModal'
import { officialExamService } from '@/services/officialExam.service'
import { proctorService } from '@/services/proctor.service'
import { toast } from '@/components/common/toastStore'
import type { ExamShift } from '@/types/officialExam.types'
import type { ProctorSeatItem } from '@/types/proctor.types'

vi.mock('@/services/officialExam.service', () => ({
  officialExamService: {
    getSessionCandidates: vi.fn(),
    assignTicket: vi.fn(),
    updateTicket: vi.fn(),
    deleteTicket: vi.fn(),
  },
}))

vi.mock('@/services/proctor.service', () => ({
  proctorService: {
    getShiftAttendance: vi.fn(),
  },
}))

const shiftRoom1: ExamShift = {
  id: 'shift-1',
  sessionId: 'session-1',
  shiftName: 'Ca 1',
  roomLab: 'Lab 301',
  startTime: '2099-11-20T08:00:00Z',
  endTime: '2099-11-20T10:00:00Z',
  proctorUserId: 'proctor-1',
  examinerUserId: 'examiner-1',
  examinerName: 'Giảng viên A',
  proctorName: 'Giám thị A',
  status: 'scheduled',
  isExamPublished: false,
  maxSeats: 24,
  assignedTicketsCount: 1,
  remainingSeats: 23,
}

const shiftRoom2: ExamShift = {
  ...shiftRoom1,
  id: 'shift-2',
  roomLab: 'Lab 302',
  assignedTicketsCount: 2,
  remainingSeats: 22,
}

const shiftFull: ExamShift = {
  ...shiftRoom1,
  id: 'shift-full',
  roomLab: 'Lab Full',
  maxSeats: 2,
  assignedTicketsCount: 2,
  remainingSeats: 0,
}

const shiftPublished: ExamShift = {
  ...shiftRoom1,
  id: 'shift-pub',
  roomLab: 'Lab Pub',
  isExamPublished: true,
}

const shiftOtherSession: ExamShift = {
  ...shiftRoom1,
  id: 'shift-other',
  sessionId: 'session-2',
  roomLab: 'Lab Other',
}

const shiftInProgress: ExamShift = {
  ...shiftRoom1,
  id: 'shift-in-progress',
  roomLab: 'Lab In Progress',
  status: 'in_progress',
}

const shiftPastScheduled: ExamShift = {
  ...shiftRoom1,
  id: 'shift-past-scheduled',
  roomLab: 'Lab Past Scheduled',
  startTime: '2020-01-01T08:00:00Z',
  endTime: '2099-11-20T10:00:00Z',
  status: 'scheduled',
  isExamPublished: false,
}

function makeSeat(overrides: Partial<ProctorSeatItem> = {}): ProctorSeatItem {
  return {
    seatNumber: 1,
    isOccupied: true,
    ticketId: 'ticket-1',
    studentId: 'student-1',
    studentCode: 'SE181313',
    fullName: 'Phạm Nguyễn Đăng Hải',
    ipAddress: null,
    status: 'SCHEDULED',
    deviceId: null,
    examSetId: null,
    setCode: null,
    examCode: null,
    isCheckedIn: false,
    isSuspended: false,
    suspensionReason: null,
    checkedInAt: null,
    submittedAt: null,
    violationCount: 0,
    ...overrides,
  }
}

function mockAttendance(seats: ProctorSeatItem[]) {
  vi.mocked(proctorService.getShiftAttendance).mockResolvedValue({
    shiftId: 'shift-1',
    shiftName: 'Ca 1',
    roomLab: 'Lab 301',
    shiftStatus: 'scheduled',
    startTime: '2099-11-20T08:00:00Z',
    endTime: '2099-11-20T10:00:00Z',
    totalSeats: 24,
    assignedTicketsCount: seats.length,
    checkedInCount: 0,
    inProgressCount: 0,
    submittedCount: 0,
    suspendedCount: 0,
    seats,
  })
}

describe('RoomStudentsModal', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(officialExamService.getSessionCandidates).mockResolvedValue({
      sessionId: 'session-1',
      examAttemptType: 'FE',
      totalCount: 1,
      allocatedCount: 1,
      unallocatedCount: 0,
      pageNumber: 1,
      pageSize: 100,
      items: [],
    })
    mockAttendance([makeSeat()])
  })

  it('edits student seat number in the same room directly and treats no-op without API call', async () => {
    const onChanged = vi.fn()
    vi.mocked(officialExamService.updateTicket).mockResolvedValue({
      id: 'ticket-1',
      shiftId: 'shift-1',
      studentId: 'student-1',
      studentCode: 'SE181313',
      seatNumber: 4,
      ipAddress: null,
      status: 'SCHEDULED',
      checkedInAt: '2099-11-20T07:00:00Z',
      examSetId: null,
    })

    render(
      <RoomStudentsModal
        open
        sessionId="session-1"
        shift={shiftRoom1}
        shifts={[shiftRoom1, shiftRoom2]}
        onClose={vi.fn()}
        onChanged={onChanged}
      />,
    )

    expect(await screen.findByText('SE181313')).toBeInTheDocument()

    // No-op: save unchanged seat closes inline editor without calling API
    fireEvent.click(screen.getByRole('button', { name: /Sửa/i }))
    fireEvent.click(screen.getByRole('button', { name: /Lưu thay đổi/i }))
    expect(officialExamService.updateTicket).not.toHaveBeenCalled()
    expect(screen.queryByRole('button', { name: /Lưu thay đổi/i })).not.toBeInTheDocument()

    // Actual seat edit: 1 -> 4
    fireEvent.click(screen.getByRole('button', { name: /Sửa/i }))
    fireEvent.change(screen.getByLabelText(/Số ghế mới/i), { target: { value: '4' } })
    fireEvent.click(screen.getByRole('button', { name: /Lưu thay đổi/i }))

    await waitFor(() => {
      expect(officialExamService.updateTicket).toHaveBeenCalledWith('ticket-1', {
        targetShiftId: 'shift-1',
        seatNumber: 4,
      })
    })
    expect(onChanged).toHaveBeenCalledTimes(1)
  })

  it('locks every ticket action once the source room is opened, matching the server rule', async () => {
    const openedSource = { ...shiftRoom1, isExamPublished: true }
    vi.mocked(officialExamService.updateTicket).mockResolvedValue({
      id: 'ticket-1',
      shiftId: 'shift-2',
      studentId: 'student-1',
      studentCode: 'SE181313',
      seatNumber: 3,
      ipAddress: null,
      status: 'SCHEDULED',
      checkedInAt: '2099-11-20T07:00:00Z',
      examSetId: null,
    })

    render(
      <RoomStudentsModal
        open
        sessionId="session-1"
        shift={openedSource}
        shifts={[openedSource, shiftRoom2]}
        onClose={vi.fn()}
        onChanged={vi.fn()}
      />,
    )

    expect(await screen.findByText('SE181313')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Chuyển ca|Sửa|Gỡ/i })).not.toBeInTheDocument()
    expect(officialExamService.updateTicket).not.toHaveBeenCalled()
  })

  it('transfers student to another room with auto seat and warns when exam set is cleared', async () => {
    const infoSpy = vi.spyOn(toast, 'info')
    const onChanged = vi.fn()
    mockAttendance([makeSeat({ examSetId: 'set-1', setCode: 'BANK-01', examCode: 'PRN231-FA26-01' })])
    vi.mocked(officialExamService.updateTicket).mockResolvedValue({
      id: 'ticket-1',
      shiftId: 'shift-2',
      studentId: 'student-1',
      studentCode: 'SE181313',
      seatNumber: 3,
      ipAddress: null,
      status: 'SCHEDULED',
      checkedInAt: '2099-11-20T07:00:00Z',
      examSetId: null,
      setCode: null,
      examCode: null,
    })

    render(
      <RoomStudentsModal
        open
        sessionId="session-1"
        shift={shiftRoom1}
        shifts={[
          shiftRoom1,
          shiftRoom2,
          shiftFull,
          shiftPublished,
          shiftOtherSession,
          shiftInProgress,
        ]}
        onClose={vi.fn()}
        onChanged={onChanged}
      />,
    )

    expect(await screen.findByText('SE181313')).toBeInTheDocument()
    expect(screen.getByText('PRN231-FA26-01')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Sửa/i }))

    const select = screen.getByRole('button', { name: /Chuyển phòng cho sinh viên SE181313/i })
    // Only scheduled & unpublished same-session shifts appear; full room is disabled
    fireEvent.click(select)
    const options = screen.getAllByRole('option')
    expect(options.map((option) => option.textContent?.trim())).toEqual([
      expect.stringContaining('Lab 301 · Ca 1'),
      expect.stringContaining('Lab 302 · Ca 1'),
      expect.stringContaining('Lab Full · Ca 1'),
    ])
    expect(screen.getByRole('option', { name: /Lab Full · Ca 1/ })).toBeDisabled()

    fireEvent.click(screen.getByRole('option', { name: /Lab 302 · Ca 1/ }))
    fireEvent.click(screen.getByRole('button', { name: /Lưu thay đổi/i }))

    await waitFor(() => {
      expect(officialExamService.updateTicket).toHaveBeenCalledWith('ticket-1', {
        targetShiftId: 'shift-2',
        seatNumber: null,
      })
    })
    expect(infoSpy).toHaveBeenCalledWith(expect.stringMatching(/Phát bộ đề/i))
    expect(onChanged).toHaveBeenCalledTimes(1)
  })

  it('validates client-side seat bounds, surfaces RFC 7807 conflict errors, and blocks stale target room fallback', async () => {
    vi.mocked(officialExamService.updateTicket).mockRejectedValueOnce({
      status: 409,
      detail: 'Số ghế #6 tại phòng Lab 301 đã có thí sinh khác.',
    })

    const { rerender } = render(
      <RoomStudentsModal
        open
        sessionId="session-1"
        shift={shiftRoom1}
        shifts={[shiftRoom1, shiftRoom2]}
        onClose={vi.fn()}
        onChanged={vi.fn()}
      />,
    )

    expect(await screen.findByText('SE181313')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Sửa/i }))

    // Blank seat in same room rejected
    fireEvent.change(screen.getByLabelText(/Số ghế mới/i), { target: { value: '' } })
    fireEvent.click(screen.getByRole('button', { name: /Lưu thay đổi/i }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/Vui lòng nhập số ghế/i)
    expect(officialExamService.updateTicket).not.toHaveBeenCalled()

    // Out of bounds rejected
    fireEvent.change(screen.getByLabelText(/Số ghế mới/i), { target: { value: '25' } })
    fireEvent.click(screen.getByRole('button', { name: /Lưu thay đổi/i }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/từ 1 đến 24/i)
    expect(officialExamService.updateTicket).not.toHaveBeenCalled()

    // API 409 error shown & editor remains open
    fireEvent.change(screen.getByLabelText(/Số ghế mới/i), { target: { value: '6' } })
    fireEvent.click(screen.getByRole('button', { name: /Lưu thay đổi/i }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/đã có thí sinh khác/i)
    expect(screen.getByRole('button', { name: /Lưu thay đổi/i })).toBeInTheDocument()

    // Select shift-2, then shift-2 becomes published via props update -> must reject instead of falling back to shift-1
    fireEvent.click(screen.getByRole('button', { name: /Chuyển phòng cho sinh viên SE181313/i }))
    fireEvent.click(await screen.findByRole('option', { name: /Lab 302 · Ca 1/ }))
    rerender(
      <RoomStudentsModal
        open
        sessionId="session-1"
        shift={shiftRoom1}
        shifts={[shiftRoom1, { ...shiftRoom2, isExamPublished: true }]}
        onClose={vi.fn()}
        onChanged={vi.fn()}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: /Lưu thay đổi/i }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/không còn khả dụng/i)
    expect(officialExamService.updateTicket).toHaveBeenCalledTimes(1)
  })

  it('keeps success state when onChanged refresh fails after updateTicket succeeds', async () => {
    const errorSpy = vi.spyOn(toast, 'error')
    vi.mocked(officialExamService.updateTicket).mockResolvedValue({
      id: 'ticket-1',
      shiftId: 'shift-1',
      studentId: 'student-1',
      studentCode: 'SE181313',
      seatNumber: 8,
      ipAddress: null,
      status: 'SCHEDULED',
      checkedInAt: '2099-11-20T07:00:00Z',
      examSetId: null,
    })

    render(
      <RoomStudentsModal
        open
        sessionId="session-1"
        shift={shiftRoom1}
        shifts={[shiftRoom1]}
        onClose={vi.fn()}
        onChanged={() => Promise.reject(new Error('Refresh timeout'))}
      />,
    )

    expect(await screen.findByText('SE181313')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Sửa/i }))
    fireEvent.change(screen.getByLabelText(/Số ghế mới/i), { target: { value: '8' } })
    fireEvent.click(screen.getByRole('button', { name: /Lưu thay đổi/i }))

    await waitFor(() => {
      expect(screen.queryByRole('button', { name: /Lưu thay đổi/i })).not.toBeInTheDocument()
    })
    expect(errorSpy).not.toHaveBeenCalled()
    expect(await screen.findByRole('alert')).toBeInTheDocument()
  })

  it('hides edit and remove buttons when shift is published, in_progress, or ticket is in-progress/device-bound, or the room has reached its start time', async () => {
    // 1. Published shift
    const { rerender } = render(
      <RoomStudentsModal
        open
        sessionId="session-1"
        shift={{ ...shiftRoom1, isExamPublished: true }}
        shifts={[shiftRoom1, shiftRoom2]}
        onClose={vi.fn()}
        onChanged={vi.fn()}
      />,
    )
    expect(await screen.findByText('SE181313')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Sửa$/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Gỡ$/i })).not.toBeInTheDocument()

    // 2. Shift already in_progress -> locked
    rerender(
      <RoomStudentsModal
        open
        sessionId="session-1"
        shift={shiftInProgress}
        shifts={[shiftInProgress]}
        onClose={vi.fn()}
        onChanged={vi.fn()}
      />,
    )
    expect(await screen.findByText('SE181313')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Sửa$/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Gỡ$/i })).not.toBeInTheDocument()

    // 3. Phòng chưa mở đề nhưng đã tới giờ bắt đầu -> khóa danh sách (KT-03)
    rerender(
      <RoomStudentsModal
        open
        sessionId="session-1"
        shift={shiftPastScheduled}
        shifts={[shiftPastScheduled]}
        onClose={vi.fn()}
        onChanged={vi.fn()}
      />,
    )
    expect(await screen.findByText('SE181313')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Sửa$/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Gỡ$/i })).not.toBeInTheDocument()

    // 4. Scheduled shift, but tickets are IN_PROGRESS or device-bound
    mockAttendance([
      makeSeat({ ticketId: 't-inprog', seatNumber: 1, studentCode: 'SE181001', status: 'IN_PROGRESS' }),
      makeSeat({ ticketId: 't-device', seatNumber: 2, studentCode: 'SE181002', deviceId: 'dev-01' }),
    ])
    rerender(
      <RoomStudentsModal
        open
        sessionId="session-1"
        shift={shiftRoom1}
        shifts={[shiftRoom1]}
        onClose={vi.fn()}
        onChanged={vi.fn()}
      />,
    )
    expect(await screen.findByText('SE181001')).toBeInTheDocument()
    expect(screen.getByText('SE181002')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Sửa$/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Gỡ$/i })).not.toBeInTheDocument()
  })

  it('does not duplicate Phòng prefix in dialog eyebrow when roomLab already starts with Phòng', async () => {
    vi.mocked(proctorService.getShiftAttendance).mockResolvedValue({
      shiftId: 'shift-p101',
      shiftName: 'Ca 1',
      roomLab: 'Phòng 101',
      shiftStatus: 'scheduled',
      startTime: shiftRoom1.startTime,
      endTime: shiftRoom1.endTime,
      totalSeats: 24,
      assignedTicketsCount: 0,
      checkedInCount: 0,
      inProgressCount: 0,
      submittedCount: 0,
      suspendedCount: 0,
      seats: [],
    })
    vi.mocked(officialExamService.getSessionCandidates).mockResolvedValue({
      sessionId: 'session-1',
      examAttemptType: 'FE',
      totalCount: 0,
      allocatedCount: 0,
      unallocatedCount: 0,
      pageNumber: 1,
      pageSize: 50,
      items: [],
    })

    render(
      <RoomStudentsModal
        open
        sessionId="session-1"
        shift={{ ...shiftRoom1, id: 'shift-p101', roomLab: 'Phòng 101' }}
        shifts={[]}
        onClose={vi.fn()}
        onChanged={vi.fn()}
      />,
    )

    expect(await screen.findByText(/PHÒNG 101 · 0\/24 GHẾ/i)).toBeInTheDocument()
    expect(screen.queryByText(/PHÒNG PHÒNG/i)).not.toBeInTheDocument()
  })

  it('locks add-student and edit/remove controls when shift is published or has already ended', async () => {
    vi.mocked(proctorService.getShiftAttendance).mockResolvedValue({
      shiftId: 'shift-ended',
      shiftName: 'Ca đã qua giờ',
      roomLab: 'Lab 301',
      shiftStatus: 'scheduled',
      startTime: '2020-01-01T08:00:00Z',
      endTime: '2020-01-01T09:00:00Z',
      totalSeats: 24,
      assignedTicketsCount: 1,
      checkedInCount: 0,
      inProgressCount: 0,
      submittedCount: 0,
      suspendedCount: 0,
      seats: [makeSeat({ ticketId: 't-ended', studentCode: 'SE181009' })],
    })
    vi.mocked(officialExamService.getSessionCandidates).mockResolvedValue({
      sessionId: 'session-1',
      examAttemptType: 'FE',
      totalCount: 1,
      allocatedCount: 0,
      unallocatedCount: 1,
      pageNumber: 1,
      pageSize: 50,
      items: [
        {
          studentId: 'stu-9',
          studentCode: 'SE181099',
          fullName: 'Sinh viên chưa xếp',
          email: 'se181099@fpt.edu.vn',
          importedAt: '2026-10-01T08:00:00Z',
          isAllocated: false,
          ticketId: null,
          shiftId: null,
          roomLab: null,
          seatNumber: null,
          ticketStatus: null,
        },
      ],
    })

    const { rerender } = render(
      <RoomStudentsModal
        open
        sessionId="session-1"
        shift={{
          ...shiftRoom1,
          id: 'shift-ended',
          startTime: '2020-01-01T08:00:00Z',
          endTime: '2020-01-01T09:00:00Z',
          isExamPublished: false,
        }}
        shifts={[]}
        onClose={vi.fn()}
        onChanged={vi.fn()}
      />,
    )

    expect(await screen.findByText('SE181009')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Thêm vào phòng/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Sửa$/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Gỡ$/i })).not.toBeInTheDocument()

    rerender(
      <RoomStudentsModal
        open
        sessionId="session-1"
        shift={{ ...shiftRoom1, id: 'shift-ended', isExamPublished: true }}
        shifts={[]}
        onClose={vi.fn()}
        onChanged={vi.fn()}
      />,
    )
    expect(screen.queryByRole('button', { name: /Thêm vào phòng/i })).not.toBeInTheDocument()
  })
})
