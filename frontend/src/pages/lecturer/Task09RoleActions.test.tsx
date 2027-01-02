import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { AppealManagementPage } from './AppealManagementPage'
import { DeadLetterQueuePage } from './DeadLetterQueuePage'
import { ProctorAttendancePage } from '../proctor/ProctorAttendancePage'
import { BrowserRouter, MemoryRouter } from 'react-router-dom'
import { AppLayout } from '@/components/layout/AppLayout'
import { Sidebar } from '@/components/layout/Sidebar'
import { ExaminationOfficerLayout } from '@/layouts/ExaminationOfficerLayout'
import { AuditEvidencePage } from './AuditEvidencePage'

const mocks = vi.hoisted(() => ({
  role: 'ExaminationOfficer',
  userId: 'actor',
  sessions: vi.fn(), shifts: vi.fn(), structures: vi.fn(), createSession: vi.fn(),
  configureFollowUp: vi.fn(), getAntiCheatLogs: vi.fn(),
  createStructure: vi.fn(), updateStructure: vi.fn(), lecturerCourses: vi.fn(),
  appeals: vi.fn(), regrade: vi.fn(), listDlq: vi.fn(), replay: vi.fn(), resolve: vi.fn(),
  attendance: vi.fn(), updateAttendance: vi.fn(), violation: vi.fn(), suspend: vi.fn(),
  audit: vi.fn(), publish: vi.fn(),
}))
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({
  user: { id: mocks.userId, role: mocks.role }, hasRole: (roles: string[]) => roles.includes(mocks.role),
}) }))
vi.mock('@/hooks/useAntiCheatHub', () => ({
  useAntiCheatHub: () => ({
    status: 'idle',
    isConnected: false,
    alerts: [],
    latestAlert: null,
    reconnectVersion: 0,
    lastError: null,
    clearAlerts: vi.fn(),
  }),
}))
vi.mock('@/services/officialExam.service', () => ({ officialExamService: {
  getSessions: mocks.sessions, getShifts: mocks.shifts, getExamStructures: mocks.structures,
  createSession: mocks.createSession, configureFollowUp: mocks.configureFollowUp,
  getAntiCheatLogs: mocks.getAntiCheatLogs,
  createExamStructure: mocks.createStructure, updateExamStructure: mocks.updateStructure,
  getAuditEvidence: mocks.audit, publishGrades: mocks.publish,
} }))
vi.mock('@/services/course.service', () => ({ courseService: {
  getLecturerCourses: mocks.lecturerCourses,
} }))
vi.mock('@/services/appeals.service', () => ({ appealsService: { list: mocks.appeals, regrade: mocks.regrade } }))
vi.mock('@/services/deadLetterQueue.service', () => ({
  deadLetterQueueService: {
    list: mocks.listDlq,
    replay: mocks.replay,
    resolve: mocks.resolve,
    listForAdmin: mocks.listDlq,
    replayForAdmin: mocks.replay,
    resolveForAdmin: mocks.resolve,
    listForExaminationOfficer: mocks.listDlq,
    replayForExaminationOfficer: mocks.replay,
    resolveForExaminationOfficer: mocks.resolve,
  },
}))
vi.mock('@/services/proctor.service', () => ({ proctorService: {
  getShiftAttendance: mocks.attendance, updateTicketAttendance: mocks.updateAttendance,
  recordViolation: mocks.violation, suspendTicket: mocks.suspend,
} }))

const appeal = {
  id: 'appeal-1', studentCode: 'SE1', studentName: 'Student', sessionTitle: 'Exam',
  reason: 'Review this answer', status: 'ASSIGNED', assignedTo: 'actor', originalScore: 5,
}
const monitor = {
  shiftId: 'shift-1', shiftName: 'Morning', roomLab: 'Lab', shiftStatus: 'SCHEDULED',
  assignedTicketsCount: 1, checkedInCount: 0, inProgressCount: 0, submittedCount: 0, suspendedCount: 0,
  seats: [{ seatNumber: 1, ticketId: 'ticket', fullName: 'Student', isOccupied: true, isCheckedIn: false }],
}

beforeEach(() => {
  mocks.role = 'ExaminationOfficer'
  mocks.userId = 'actor'
  mocks.sessions.mockResolvedValue([])
  mocks.shifts.mockResolvedValue([])
  mocks.structures.mockResolvedValue([])
  mocks.createSession.mockResolvedValue({})
  mocks.configureFollowUp.mockResolvedValue({
    id: 'session-1',
    courseId: 'course-1',
    title: 'PRN231 FE',
    examDate: '2026-11-20',
    hasFollowUp: true,
    maxFollowUpQuestions: 3,
    examInputMode: 'VoiceWithTranscriptEdit',
    transcriptBufferSeconds: 60,
    status: 'scheduled',
  })
  mocks.getAntiCheatLogs.mockResolvedValue([])
  mocks.createStructure.mockResolvedValue({
    id: 'structure-new',
    courseId: 'course-1',
    courseCode: 'PRN231',
    createdBy: 'actor',
    name: 'New Structure',
    totalQuestions: 5,
    durationMinutes: 30,
    bloomDistribution: '{"Remember":2}',
    isActive: true,
    createdAt: '2026-11-18T00:00:00Z',
  })
  mocks.updateStructure.mockResolvedValue({})
  mocks.lecturerCourses.mockResolvedValue([{ id: 'course-1', code: 'PRN231', name: 'Backend' }])
  mocks.appeals.mockResolvedValue([appeal])
  mocks.listDlq.mockResolvedValue([])
  mocks.attendance.mockResolvedValue(monitor)
  mocks.audit.mockResolvedValue([{
    ticketId: 'ticket', studentCode: 'SE1', fullName: 'Student', seatNumber: 1,
    status: 'AUDITED', aiScore: 8, finalScore: 8, confidenceScore: 0.9,
    isSuspicious: false, isLocked: false,
  }])
  window.history.replaceState({}, '', '/')
})

describe('Task 09 appeal action boundaries', () => {
  it('EO can assign a submitted appeal to a lecturer', async () => {
    mocks.appeals.mockResolvedValue([{ ...appeal, status: 'SUBMITTED_TO_EXAM_OFFICE' }])
    render(<AppealManagementPage />)
    expect(await screen.findByRole('button', { name: 'Phân công GV chấm lại' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Phân công GV chấm lại' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Phê duyệt quyết định cuối' })).toBeDisabled()
  })
  it('EO can make the final decision after lecturer regrade', async () => {
    mocks.appeals.mockResolvedValue([{ ...appeal, status: 'REGRADED_BY_LECTURER' }])
    render(<AppealManagementPage />)
    expect(await screen.findByRole('button', { name: 'Phê duyệt quyết định cuối' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Phê duyệt quyết định cuối' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Phân công GV chấm lại' })).toBeDisabled()
  })
  it('Admin does not inherit assignment or final-decision authority', async () => {
    mocks.role = 'Admin'
    render(<AppealManagementPage />)
    expect(screen.getByRole('alert')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Phê duyệt quyết định cuối' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Phân công GV chấm lại' })).toBeNull()
    expect(mocks.appeals).not.toHaveBeenCalled()
  })
  it('Instructor can access assigned appeals to regrade without seeing EO allocation or decision controls', async () => {
    mocks.role = 'Instructor'
    mocks.appeals.mockResolvedValue([{ ...appeal, status: 'ASSIGNED_TO_LECTURER', assignedTo: 'actor' }])
    render(<AppealManagementPage />)
    expect(await screen.findByRole('button', { name: 'Gửi biên bản & chốt điểm' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Phân công GV chấm lại' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Phê duyệt quyết định cuối' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Đề xuất phân bổ tự động' })).toBeNull()
  })
  it('DepartmentHead cannot access appeal management controls', async () => {
    mocks.role = 'DepartmentHead'
    mocks.appeals.mockResolvedValue([{ ...appeal, status: 'ASSIGNED_TO_LECTURER', assignedTo: 'actor' }])
    render(<AppealManagementPage />)
    expect(screen.getByRole('alert')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Gửi biên bản & chốt điểm' })).toBeNull()
    expect(mocks.appeals).not.toHaveBeenCalled()
  })
})

describe('Task 09 proctor actions', () => {
  it.each(['Admin', 'DepartmentHead', 'Student'])('%s cannot load attendance', async (role) => {
    mocks.role = role
    window.history.replaceState({}, '', '/?shiftId=shift-1')
    render(<ProctorAttendancePage />, { wrapper: BrowserRouter })
    expect(screen.getByRole('alert')).toBeTruthy()
    expect(mocks.attendance).not.toHaveBeenCalled()
  })
  it.each([
    ['Proctor', true],
    ['Instructor', true],
    ['ExaminationOfficer', false],
  ])('%s has only its authorized controls', async (role, attendance) => {
    mocks.role = role
    window.history.replaceState({}, '', '/?shiftId=shift-1')
    render(<ProctorAttendancePage />, { wrapper: BrowserRouter })
    fireEvent.click(await screen.findByRole('button', { name: /#01/ }))
    // Seat mock is not checked in → Proctor sees Có mặt, never Báo cáo yet.
    expect(Boolean(screen.queryByRole('button', { name: /Có mặt/i }))).toBe(attendance)
    expect(screen.queryByRole('button', { name: 'Báo cáo vi phạm' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Đình chỉ vé' })).toBeNull()
  })
})

describe('Task 09 DLQ flows', () => {
  it.each([
    ['Admin', 'PRACTICE'],
    ['Admin', 'IN_CLASS_EXAM'],
    ['ExaminationOfficer', 'OFFICIAL_EXAM'],
  ])('%s can replay an allowed %s task', async (role, flowType) => {
    mocks.role = role
    mocks.listDlq.mockResolvedValue([{ id: 'task', flowType, status: 'pending', retryCount: 1, taskType: 'GRADING', errorMessage: 'Retry needed', createdAt: '2026-11-14' }])
    mocks.replay.mockResolvedValue({ message: 'Replayed' })
    render(<MemoryRouter><DeadLetterQueuePage /></MemoryRouter>)
    fireEvent.click(await screen.findByRole('button', { name: 'Chấm lại' }))
    await waitFor(() => expect(mocks.replay).toHaveBeenCalledWith('task'))
  })
  it.each([
    ['Admin', ['Tất cả luồng được phép', 'Luyện tập', 'Thi thử', 'Kiểm tra trên lớp'], 'ALL'],
    ['ExaminationOfficer', ['Thi chính thức'], 'OFFICIAL_EXAM'],
  ])('%s requests and offers only allowed flows', async (role, expectedLabels, initialFlow) => {
    mocks.role = role
    render(<MemoryRouter><DeadLetterQueuePage /></MemoryRouter>)
    if (role === 'Admin') {
      await waitFor(() => expect(mocks.listDlq).toHaveBeenCalledWith('pending', initialFlow))
    } else {
      await waitFor(() => expect(mocks.listDlq).toHaveBeenCalledWith('pending'))
    }
    fireEvent.click(screen.getByRole('button', { name: 'Luồng nghiệp vụ' }))
    const optionElements = await screen.findAllByRole('option')
    const optionTexts = optionElements.map((option) => option.textContent?.trim())
    expect(optionTexts).toEqual(expectedLabels)
    if (role === 'Admin') {
      expect(screen.queryByText('Thi chính thức')).toBeNull()
      fireEvent.click(screen.getByRole('option', { name: 'Kiểm tra trên lớp' }))
      await waitFor(() => expect(mocks.listDlq).toHaveBeenLastCalledWith('pending', 'IN_CLASS_EXAM'))
    } else {
      expect(screen.queryByText('Kiểm tra trên lớp')).toBeNull()
    }
  })
  it.each(['Instructor', 'DepartmentHead', 'Proctor', 'Student'])('%s does not load DLQ', async (role) => {
    mocks.role = role
    render(<MemoryRouter><DeadLetterQueuePage /></MemoryRouter>)
    expect(screen.getByRole('alert')).toBeTruthy()
    await waitFor(() => expect(mocks.listDlq).not.toHaveBeenCalled())
  })

  it('Admin selecting "Tất cả trạng thái" calls listForAdmin(undefined, "ALL") and mounts /admin/dlq?status=all cleanly', async () => {
    mocks.role = 'Admin'
    const { unmount } = render(
      <MemoryRouter initialEntries={['/admin/dlq']}>
        <DeadLetterQueuePage />
      </MemoryRouter>,
    )

    await waitFor(() => expect(mocks.listDlq).toHaveBeenCalledWith('pending', 'ALL'))
    fireEvent.click(screen.getByRole('button', { name: 'Trạng thái' }))
    fireEvent.click(await screen.findByRole('option', { name: 'Tất cả trạng thái' }))

    await waitFor(() => expect(mocks.listDlq).toHaveBeenLastCalledWith(undefined, 'ALL'))
    expect(screen.getByRole('button', { name: 'Trạng thái' })).toHaveTextContent('Tất cả trạng thái')
    unmount()

    mocks.listDlq.mockClear()
    render(
      <MemoryRouter initialEntries={['/admin/dlq?status=all']}>
        <DeadLetterQueuePage />
      </MemoryRouter>,
    )

    await waitFor(() => expect(mocks.listDlq).toHaveBeenCalledWith(undefined, 'ALL'))
    expect(screen.getByRole('button', { name: 'Trạng thái' })).toHaveTextContent('Tất cả trạng thái')
  })

  it('Admin displays PRACTICE and IN_CLASS_EXAM rows while filtering out OFFICIAL_EXAM and OfficialExamGrading rows, and renders resolve errors inside FormDialog', async () => {
    mocks.role = 'Admin'
    mocks.listDlq.mockResolvedValue([
      {
        id: 'task-practice',
        flowType: 'PRACTICE',
        status: 'pending',
        retryCount: 1,
        taskType: 'GRADING',
        errorMessage: 'Practice task error',
        createdAt: '2026-11-18T08:00:00Z',
      },
      {
        id: 'task-inclass',
        flowType: 'IN_CLASS_EXAM',
        status: 'pending',
        retryCount: 2,
        taskType: 'GRADING',
        errorMessage: 'In-class task should be visible',
        createdAt: '2026-11-18T08:01:00Z',
      },
      {
        id: 'task-official',
        flowType: 'OFFICIAL_EXAM',
        status: 'pending',
        retryCount: 3,
        taskType: 'GRADING',
        errorMessage: 'Official task should stay hidden',
        createdAt: '2026-11-18T08:02:00Z',
      },
      {
        id: 'task-official-null-flow',
        flowType: null,
        status: 'pending',
        retryCount: 4,
        taskType: 'OfficialExamGrading',
        errorMessage: 'Legacy official task should stay hidden',
        createdAt: '2026-11-18T08:03:00Z',
      },
    ])
    mocks.resolve.mockRejectedValueOnce({
      status: 409,
      detail: 'Tác vụ DLQ đã được xử lý trước đó.',
    })

    render(
      <MemoryRouter initialEntries={['/admin/dlq']}>
        <DeadLetterQueuePage />
      </MemoryRouter>,
    )

    expect(await screen.findByText('Practice task error')).toBeTruthy()
    expect(screen.getByText('In-class task should be visible')).toBeTruthy()
    expect(screen.queryByText('Official task should stay hidden')).toBeNull()
    expect(screen.queryByText('Legacy official task should stay hidden')).toBeNull()

    fireEvent.click(screen.getAllByRole('button', { name: 'Đánh dấu đã xử lý' })[0])
    const dialog = await screen.findByRole('dialog')
    fireEvent.change(screen.getByLabelText(/Ghi chú xử lý sự cố/i), {
      target: { value: 'abc' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận đã xử lý' }))
    expect(
      await screen.findByText('Ghi chú xử lý sự cố là bắt buộc và phải có tối thiểu 5 ký tự.'),
    ).toBeInTheDocument()
    expect(mocks.resolve).not.toHaveBeenCalled()

    fireEvent.change(screen.getByLabelText(/Ghi chú xử lý sự cố/i), {
      target: { value: 'Đã kiểm tra và chấm tay xong' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận đã xử lý' }))

    await waitFor(() => {
      expect(dialog.querySelector('[role="alert"]')).toHaveTextContent(
        'Bài chấm lỗi đã được xử lý trước đó.',
      )
    })
  })

  it.each(['PRACTICE', 'MOCK_EXAM', 'IN_CLASS_EXAM'])(
    'M1: Admin can replay and resolve abandoned %s DLQ tasks while resolved tasks stay disabled',
    async (flowType) => {
      mocks.role = 'Admin'
      mocks.listDlq.mockResolvedValue([
        {
          id: `abandoned-${flowType}`,
          flowType,
          status: 'abandoned',
          retryCount: 5,
          taskType: 'GRADING',
          errorMessage: `Abandoned ${flowType} task`,
          createdAt: '2026-11-28T08:00:00Z',
        },
        {
          id: `resolved-${flowType}`,
          flowType,
          status: 'resolved',
          retryCount: 2,
          taskType: 'GRADING',
          errorMessage: `Resolved ${flowType} task`,
          createdAt: '2026-11-28T08:00:00Z',
          resolvedAt: '2026-11-28T09:00:00Z',
        },
      ])
      mocks.replay.mockResolvedValue({ message: 'Replayed abandoned' })
      mocks.resolve.mockResolvedValue({ message: 'Resolved abandoned' })

      render(
        <MemoryRouter initialEntries={['/admin/dlq?status=all']}>
          <DeadLetterQueuePage />
        </MemoryRouter>,
      )

      await screen.findByText(`Abandoned ${flowType} task`)
      const replayButtons = screen.getAllByRole('button', { name: 'Chấm lại' })
      const resolveButtons = screen.getAllByRole('button', { name: 'Đánh dấu đã xử lý' })

      expect(replayButtons[0]).toBeEnabled()
      expect(resolveButtons[0]).toBeEnabled()
      expect(replayButtons[1]).toBeDisabled()
      expect(resolveButtons[1]).toBeDisabled()

      fireEvent.click(replayButtons[0])
      await waitFor(() => expect(mocks.replay).toHaveBeenCalledWith(`abandoned-${flowType}`))

      fireEvent.click(resolveButtons[0])
      fireEvent.change(screen.getByLabelText(/Ghi chú xử lý sự cố/i), {
        target: { value: 'Đã xác minh và đóng tác vụ' },
      })
      fireEvent.click(screen.getByRole('button', { name: 'Xác nhận đã xử lý' }))
      await waitFor(() =>
        expect(mocks.resolve).toHaveBeenCalledWith(
          `abandoned-${flowType}`,
          'Đã xác minh và đóng tác vụ',
        ),
      )
    },
  )
})

describe('Task 09 publish controls', () => {
  it.each(['ExaminationOfficer', 'Instructor', 'DepartmentHead', 'Admin', 'Proctor', 'Student'])('%s never sees grade publication controls on AuditEvidencePage', async (role) => {
    mocks.role = role
    render(<MemoryRouter initialEntries={['/lecturer/audit?shiftId=11111111-1111-1111-1111-111111111111']}><AuditEvidencePage /></MemoryRouter>)
    await screen.findByText('Phân nhóm hậu kiểm')
    expect(screen.queryByRole('button', { name: 'Công bố điểm toàn ca' })).toBeNull()
    fireEvent.click(screen.getByRole('tab', { name: /^Tất cả/ }))
    const canAudit = ['Instructor', 'DepartmentHead'].includes(role)
    expect(Boolean(screen.queryByRole('button', { name: 'Lưu điểm hậu kiểm' }))).toBe(canAudit)
    expect(Boolean(screen.queryByRole('button', { name: 'Lưu xác nhận hậu kiểm' }))).toBe(canAudit)
    expect(screen.queryByRole('button', { name: /^Xác nhận$/ })).toBeNull()
    expect(mocks.publish).not.toHaveBeenCalled()
  })

  it('M4-8: AuditEvidencePage shows Chờ công bố toàn ca when all tickets are locked AUDITED (not PUBLISHED)', async () => {
    mocks.role = 'Instructor'
    mocks.audit.mockResolvedValueOnce([
      {
        ticketId: 'ticket-locked-audited',
        studentCode: 'SE170001',
        fullName: 'Nguyen Van A',
        seatNumber: 1,
        status: 'AUDITED',
        aiScore: 8,
        finalScore: 8,
        confidenceScore: 0.9,
        isSuspicious: false,
        isLocked: true,
      },
    ])

    render(
      <MemoryRouter initialEntries={['/lecturer/audit?shiftId=11111111-1111-1111-1111-111111111111']}>
        <AuditEvidencePage />
      </MemoryRouter>,
    )

    expect(await screen.findByText('Chờ công bố toàn ca')).toBeInTheDocument()
    expect(screen.queryByText('Điểm đã công bố')).toBeNull()
  })
})

describe('Task 09 sidebar portal boundaries', () => {
  it.each([
    ['Instructor', 'Quản lý lớp học', 'Ngân hàng câu hỏi', ['Lỗi chấm ca lớp', 'Phúc khảo được giao', 'Hậu kiểm điểm']],
    ['Instructor', 'Hậu kiểm theo ca', 'Chấm phúc khảo', [ 'Lỗi chấm ca lớp', 'Quản lý phúc khảo']],
    ['DepartmentHead', 'Yêu cầu duyệt', 'Chuẩn bị đề', ['Quản lý phúc khảo']],
    ['Admin', 'Bài chấm cần xử lý', null, ['Quản lý phúc khảo']],
  ] as Array<[string, string, string | null, string[]]>)('%s sees only its permitted portals in the shared sidebar', (role, primaryLink, secondaryLink, hiddenLinks) => {
    mocks.role = role
    render(<MemoryRouter><Sidebar collapsed={false} mobileOpen={false} onCollapse={vi.fn()} onMobileClose={vi.fn()} /></MemoryRouter>)
    expect(screen.getByRole('link', { name: primaryLink })).toBeTruthy()
    if (secondaryLink) expect(screen.getByRole('link', { name: secondaryLink })).toBeTruthy()
    for (const hidden of hiddenLinks) {
      expect(screen.queryByRole('link', { name: hidden })).toBeNull()
    }
    expect(screen.queryByRole('link', { name: 'Kỳ thi chính thức' })).toBeNull()
  })

  it('Proctor uses the shared header without a sidebar or a menu button', () => {
    mocks.role = 'Proctor'
    render(<MemoryRouter initialEntries={['/proctor']}><AppLayout showSidebar={false} /></MemoryRouter>)
    expect(screen.getByRole('link', { name: /OralExam AI.*Cổng giám thị/i })).toHaveAttribute('href', '/proctor')
    expect(screen.getByRole('button', { name: 'Thông báo' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Mở menu điều hướng' })).not.toBeInTheDocument()
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument()
  })

  it('EO uses its dedicated layout and sees only official-exam task 09 portals', () => {
    mocks.role = 'ExaminationOfficer'
    render(<MemoryRouter><ExaminationOfficerLayout /></MemoryRouter>)
    expect(screen.getByRole('link', { name: 'Kỳ thi chính thức' })).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Phúc khảo' })).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Bài chấm cần xử lý' })).toBeTruthy()
    expect(screen.queryByRole('link', { name: 'Phúc khảo được giao' })).toBeNull()
  })
})
