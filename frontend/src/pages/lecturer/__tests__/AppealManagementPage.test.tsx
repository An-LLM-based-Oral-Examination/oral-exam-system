import { Sidebar } from '@/components/layout/Sidebar'
import { WorkspaceNavigation } from '@/components/layout/WorkspaceNavigation'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { ds } from '@/design/system'
import { AppealManagementPage } from '../AppealManagementPage'
import { LecturerExamReviewPage } from '../LecturerExamReviewPage'
import type { Appeal, AppealAllocationProposal } from '@/types/appeal.types'
import type { AuditEvidenceItem } from '@/types/officialExam.types'

const mocks = vi.hoisted(() => ({
  role: 'ExaminationOfficer',
  userId: 'eo-1',
  list: vi.fn(),
  getById: vi.fn(),
  getEvidence: vi.fn(),
  getAllocationProposal: vi.fn(),
  assignLecturer: vi.fn(),
  batchAssign: vi.fn(),
  regrade: vi.fn(),
  review: vi.fn(),
  getShifts: vi.fn(),
  getAuditEvidence: vi.fn(),
}))

vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({
    user: { id: mocks.userId, role: mocks.role, fullName: 'Test Actor', email: 'actor@test.local' },
    hasRole: (roles: string[]) => roles.includes(mocks.role),
  }),
}))

vi.mock('@/services/appeals.service', () => ({
  appealsService: {
    list: mocks.list,
    getById: mocks.getById,
    getEvidence: mocks.getEvidence,
    getAllocationProposal: mocks.getAllocationProposal,
    assignLecturer: mocks.assignLecturer,
    batchAssign: mocks.batchAssign,
    regrade: mocks.regrade,
    review: mocks.review,
  },
}))

vi.mock('@/services/officialExam.service', () => ({
  officialExamService: { getShifts: mocks.getShifts, getAuditEvidence: mocks.getAuditEvidence },
}))

const submittedAppeal: Appeal = {
  id: 'appeal-submitted-1',
  ticketId: 'ticket-1',
  studentId: 'student-1',
  studentCode: 'SE170001',
  studentName: 'Nguyen Van A',
  sessionId: 'session-1',
  sessionTitle: 'PRN231 · FE',
  submissionId: null,
  reason: 'Em trình bày đủ ý về Dependency Injection ở phút thứ 2.',
  status: 'SUBMITTED_TO_EXAM_OFFICE',
  assignedTo: undefined,
  assignedToName: '',
  reviewedBy: null,
  reviewedByName: null,
  decision: null,
  originalScore: 6.5,
  proposedScore: null,
  reviewNotes: null,
  createdAt: '2026-11-15T08:00:00.000Z',
  updatedAt: '2026-11-15T08:00:00.000Z',
  resolvedAt: null,
}

const assignedAppeal: Appeal = {
  ...submittedAppeal,
  id: 'appeal-assigned-2',
  studentCode: 'SE170002',
  studentName: 'Tran Thi B',
  status: 'ASSIGNED_TO_LECTURER',
  assignedTo: 'lecturer-2',
  assignedToName: 'Giảng viên B',
}

const regradedAppeal: Appeal = {
  ...submittedAppeal,
  id: 'appeal-regraded-3',
  studentCode: 'SE170003',
  studentName: 'Le Van C',
  status: 'REGRADED_BY_LECTURER',
  assignedTo: 'lecturer-2',
  assignedToName: 'Giảng viên B',
  proposedScore: 8.0,
  reviewNotes: 'Nghe lại audio thấy thí sinh trả lời đúng kiến trúc Clean Architecture.',
}

const sampleEvidence: AuditEvidenceItem = {
  ticketId: 'ticket-1',
  studentCode: 'SE170002',
  fullName: 'Tran Thi B',
  seatNumber: 3,
  status: 'PUBLISHED',
  audioR2Url: null,
  audioHashSha256: 'c'.repeat(64),
  transcriptWhisper: 'Thí sinh giải thích rõ ràng vòng đời Scoped và Transient.',
  aiScore: 6.5,
  confidenceScore: 0.88,
  isSuspicious: false,
  suspiciousReason: null,
  cotTrace: 'Điểm thành phần DI đạt 4/5.',
  finalScore: 6.5,
  isLocked: true,
}

const sampleProposal: AppealAllocationProposal = {
  totalAppeals: 1,
  totalLecturers: 3,
  exceedsStandardQuota: false,
  lecturerSummaries: [
    { lecturerId: 'lecturer-initial', lecturerName: 'Giám Khảo Đầu', email: 'gk@fpt.edu.vn', assignedCount: 2 },
    { lecturerId: 'lecturer-2', lecturerName: 'Giảng Viên Độc Lập', email: 'gv2@fpt.edu.vn', assignedCount: 5 },
    { lecturerId: 'lecturer-full', lecturerName: 'Giảng Viên Đủ Tải', email: 'full@fpt.edu.vn', assignedCount: 24 },
  ],
  items: [
    {
      appealId: submittedAppeal.id,
      ticketId: submittedAppeal.ticketId,
      studentCode: submittedAppeal.studentCode,
      studentName: submittedAppeal.studentName,
      sessionId: submittedAppeal.sessionId,
      sessionTitle: submittedAppeal.sessionTitle,
      initialExaminerUserId: 'lecturer-initial',
      initialExaminerName: 'Giám Khảo Đầu',
      proposedLecturerId: 'lecturer-2',
      proposedLecturerName: 'Giảng Viên Độc Lập',
      originalScore: 6.5,
      reason: submittedAppeal.reason,
    },
  ],
}

describe('AppealManagementPage (Unified 5-step MF-04 Appeals)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.role = 'ExaminationOfficer'
    mocks.userId = 'eo-1'
    mocks.list.mockResolvedValue([submittedAppeal])
    mocks.getById.mockResolvedValue(regradedAppeal)
    mocks.getEvidence.mockResolvedValue(sampleEvidence)
    mocks.getAllocationProposal.mockResolvedValue(sampleProposal)
    mocks.assignLecturer.mockResolvedValue(assignedAppeal)
    mocks.batchAssign.mockResolvedValue({
      totalAssigned: 1,
      assignedCount: 1,
      failedCount: 0,
      assignedAppeals: [assignedAppeal],
    })
    mocks.regrade.mockResolvedValue(regradedAppeal)
    mocks.review.mockResolvedValue({ ...regradedAppeal, status: 'APPROVED', decision: 'APPROVED' })
  })

  it('shows both lecturer work queues and opens the requested appeal in a drawer', async () => {
    mocks.role = 'Instructor'
    mocks.userId = 'lecturer-2'
    mocks.list.mockResolvedValue([assignedAppeal])
    mocks.getShifts.mockResolvedValue([{
      id: 'shift-review', sessionId: 'session-1', shiftName: 'Ca hậu kiểm', status: 'completed',
      startTime: '2026-11-01T08:00:00Z', endTime: '2026-11-01T09:00:00Z', roomLab: 'Lab 1',
    }])
    mocks.getAuditEvidence.mockResolvedValue([{ ...sampleEvidence, submissionId: 'sub-review', fullName: 'Nguyen Van Kiem',
      status: 'SUBMITTED', isSuspicious: true, isLocked: false }])

    render(
      <MemoryRouter initialEntries={['/lecturer/appeals/appeal-assigned-2']}>
        <WorkspaceNavigation>
        <Sidebar collapsed={false} mobileOpen={false} onCollapse={vi.fn()} onMobileClose={vi.fn()} />
        <Routes>
          <Route path="/lecturer/audit/:shiftId?" element={<LecturerExamReviewPage />} />
          <Route path="/lecturer/appeals/:appealId?" element={<LecturerExamReviewPage />} />
        </Routes>
        </WorkspaceNavigation>
      </MemoryRouter>,
    )

    const appealDrawer = await screen.findByRole('dialog', { name: 'SE170002 - Tran Thi B' })
    expect(within(appealDrawer).getByRole('button', { name: 'Hoàn tất phúc khảo' })).toBeInTheDocument()
    expect(within(appealDrawer).getByText('Điểm gốc')).toBeInTheDocument()
    expect(within(appealDrawer).getByText('Điểm mới', { exact: true })).toBeInTheDocument()
    expect(await within(appealDrawer).findByText('Nhận xét của AI')).toBeInTheDocument()
    expect(within(appealDrawer).getByText('Câu trả lời')).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: /Chờ chấm lại/ })).toHaveAttribute('aria-selected', 'true')
    expect(await screen.findByRole('link', { name: /Chấm phúc khảo\s*1/ })).toHaveAttribute('aria-current', 'page')
    const auditTab = await screen.findByRole('link', { name: /Hậu kiểm theo ca\s*1/ })
    fireEvent.click(within(appealDrawer).getByRole('button', { name: 'Đóng' }))
    expect(screen.queryByRole('dialog', { name: 'SE170002 - Tran Thi B' })).not.toBeInTheDocument()
    fireEvent.click(auditTab)
    fireEvent.click(await screen.findByRole('link', { name: /Ca hậu kiểm.*Xem ca/ }))
    expect(await screen.findByRole('progressbar', { name: 'Tiến độ hậu kiểm' })).toBeInTheDocument()
    const reviewRow = await screen.findByRole('button', { name: /Xem bài/ })
    fireEvent.click(reviewRow)
    expect(await screen.findByRole('dialog', { name: 'SE170002 - Nguyen Van Kiem' })).toBeInTheDocument()
  })

  it('keeps separate drafts while switching parts and only submits on confirmation', async () => {
    mocks.role = 'Instructor'
    mocks.userId = 'lecturer-2'
    mocks.list.mockResolvedValue([assignedAppeal])
    mocks.getEvidence.mockResolvedValue({
      ...sampleEvidence,
      mainSubmissions: [1, 2].map(n => ({
        ...sampleEvidence, submissionId: 'sub-' + n, examQuestionId: 'q', questionItemId: 'part-' + n,
        orderIndex: 1, questionItemOrderIndex: n, questionItemPrompt: 'Đề ý ' + n,
        effectiveMaxPoints: 5, maxPoints: 10, finalScore: 6, aiScore: 6,
        weightedFinalScore: 3, weightedAiScore: 3,
      })),
    })
    render(<MemoryRouter initialEntries={['/lecturer/appeals/' + assignedAppeal.id]}>
      <Routes><Route path="/lecturer/appeals/:appealId?" element={<LecturerExamReviewPage />} /></Routes>
    </MemoryRouter>)
    const drawer = within(await screen.findByRole('dialog', { name: 'SE170002 - Tran Thi B' }))
    for (const [n, expected, next] of [[1, 3, '4'], [2, 3, '2.5'], [1, 4, null]] as const) {
      fireEvent.click(await drawer.findByRole('tab', { name: new RegExp('Ý ' + n) }))
      expect(drawer.getByText(/^Điểm câu ·/)).toHaveClass('sr-only')
      expect(drawer.getByText(next === null ? /^Điểm tạm ·/ : /^Điểm ý ·/)).toHaveClass('sr-only')
      fireEvent.click(drawer.getByRole('button', { name: 'Chỉnh điểm ý ' + n }))
      const input = await screen.findByLabelText('Điểm sau phúc khảo')
      expect(input).toHaveValue(expected)
      if (next === null) {
        fireEvent.change(input, { target: { value: '0' } })
        fireEvent.click(screen.getByRole('button', { name: 'Quay lại bài làm' }))
        break
      }
      fireEvent.change(input, { target: { value: next } })
      fireEvent.click(screen.getByRole('button', { name: 'Lưu điểm tạm' }))
    }
    expect(mocks.regrade).not.toHaveBeenCalled()
    fireEvent.click(drawer.getByRole('button', { name: 'Hoàn tất phúc khảo' }))
    const report = within(await screen.findByRole('dialog', { name: 'Kết quả chấm lại' }))
    expect(report.queryByRole('spinbutton')).toBeNull()
    expect(report.getByText(/Tổng điểm dự kiến 6.50/)).toBeInTheDocument()
    fireEvent.change(report.getByLabelText('Biên bản chấm lại'), { target: { value: 'Đã đối chiếu hai ý.' } })
    fireEvent.click(report.getByRole('button', { name: 'Gửi biên bản & chốt điểm' }))
    await waitFor(() => expect(mocks.regrade).toHaveBeenCalledWith(assignedAppeal.id, {
      reviewNotes: 'Đã đối chiếu hai ý.',
      answerScores: [
        { examQuestionId: 'q', questionItemId: 'part-1', score: 8 },
        { examQuestionId: 'q', questionItemId: 'part-2', score: 5 },
      ],
    }))
  })

  it('unblocks Instructor at /lecturer/appeals, loads single-ticket evidence, and submits regrade', async () => {
    mocks.role = 'Instructor'
    mocks.userId = 'lecturer-2'
    mocks.list.mockResolvedValue([assignedAppeal])
    mocks.getEvidence.mockResolvedValue({
      ...sampleEvidence,
      mainSubmissions: [1, 2].map(n => ({
        ...sampleEvidence, submissionId: 'sub-' + n, examQuestionId: 'q', questionItemId: 'part-' + n,
        orderIndex: 1, questionItemOrderIndex: n, effectiveMaxPoints: 5, maxPoints: 10,
        finalScore: 6, aiScore: 6,
      })),
    })

    render(
      <MemoryRouter initialEntries={['/lecturer/appeals']}>
        <Routes>
          <Route path="/lecturer/appeals" element={<AppealManagementPage />} />
          <Route path="/lecturer/appeals/:appealId" element={<AppealManagementPage />} />
        </Routes>
      </MemoryRouter>,
    )

    expect(await screen.findByText('SE170002')).toBeInTheDocument()
    expect(await screen.findByText(/Thí sinh giải thích rõ ràng/)).toBeInTheDocument()
    expect(mocks.getEvidence).toHaveBeenCalledWith('appeal-assigned-2')
    expect(screen.queryByRole('button', { name: 'Đề xuất phân bổ tự động' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Phê duyệt quyết định cuối' })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Chỉnh điểm Câu 1 · Ý 1' }))
    fireEvent.change(await screen.findByLabelText('Điểm sau phúc khảo'), { target: { value: '4.25' } })
    fireEvent.click(screen.getByRole('button', { name: 'Lưu điểm tạm' }))
    expect(screen.getByText(/Tổng điểm dự kiến 7.25/)).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Ghi chú xử lý'), {
      target: { value: 'Nghe lại bản ghi xác nhận câu trả lời đạt chuẩn CLO2.' },
    })
    fireEvent.click(screen.getByRole('button', { name: /Gửi biên bản/ }))

    await waitFor(() =>
      expect(mocks.regrade).toHaveBeenCalledWith('appeal-assigned-2', {
        answerScores: [
          { examQuestionId: 'q', questionItemId: 'part-1', score: 8.5 },
          { examQuestionId: 'q', questionItemId: 'part-2', score: 6 },
        ],
        reviewNotes: 'Nghe lại bản ghi xác nhận câu trả lời đạt chuẩn CLO2.',
      }),
    )
  })

  it('supports ExaminationOfficer 5-step filter, zero raw UUID input, propose-allocation <= 24/GV, and batch-assign confirmation', async () => {
    render(
      <MemoryRouter initialEntries={['/examination-officer/appeals']}>
        <Routes>
          <Route path="/examination-officer/appeals/:appealId?" element={<AppealManagementPage />} />
        </Routes>
      </MemoryRouter>,
    )

    expect(await screen.findByText('SE170001')).toBeInTheDocument()
    expect(screen.queryByPlaceholderText(/UUID|user ID/i)).toBeNull()

    const statusSelect = screen.getByLabelText('Lọc trạng thái đơn phúc khảo')
    const statusValues = Array.from(statusSelect.querySelectorAll('option')).map(
      (option) => option.value,
    )
    expect(statusValues).toEqual([
      '',
      'SUBMITTED_TO_EXAM_OFFICE',
      'ASSIGNED_TO_LECTURER',
      'REGRADED_BY_LECTURER',
      'APPROVED',
      'REJECTED',
    ])

    fireEvent.click(screen.getByRole('button', { name: /Đề xuất phân bổ tự động/ }))
    expect(await screen.findByText('5/24')).toBeInTheDocument()
    expect(screen.getByText('24/24')).toBeInTheDocument()

    const proposalDropdown = screen.getByLabelText(
      `Chọn giảng viên chấm lại cho ${submittedAppeal.studentCode}`,
    )
    const initialExaminerOption = Array.from(proposalDropdown.querySelectorAll('option')).find(
      (option) => option.value === 'lecturer-initial',
    )
    const fullQuotaOption = Array.from(proposalDropdown.querySelectorAll('option')).find(
      (option) => option.value === 'lecturer-full',
    )
    expect(initialExaminerOption).toBeDisabled()
    expect(fullQuotaOption).toBeDisabled()

    fireEvent.click(screen.getByRole('button', { name: /Xác nhận phân công \(1 đơn\)/ }))
    const dialog = await screen.findByRole('alertdialog')
    expect(dialog).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận phân công hàng loạt' }))

    await waitFor(() =>
      expect(mocks.batchAssign).toHaveBeenCalledWith({
        assignments: [{ appealId: submittedAppeal.id, lecturerId: 'lecturer-2' }],
      }),
    )
  })

  it('deep-links /examination-officer/appeals/:appealId and confirms final decision via ConfirmDialog', async () => {
    mocks.list.mockResolvedValue([submittedAppeal])
    mocks.getById.mockResolvedValue(regradedAppeal)

    render(
      <MemoryRouter initialEntries={[`/examination-officer/appeals/${regradedAppeal.id}`]}>
        <Routes>
          <Route path="/examination-officer/appeals" element={<AppealManagementPage />} />
          <Route path="/examination-officer/appeals/:appealId" element={<AppealManagementPage />} />
        </Routes>
      </MemoryRouter>,
    )

    expect(await screen.findByText('SE170003')).toBeInTheDocument()
    expect(mocks.getById).toHaveBeenCalledWith(regradedAppeal.id)

    fireEvent.change(screen.getByLabelText('Ghi chú xử lý'), {
      target: { value: 'Thẩm định biên bản chấm lại hợp lệ, chấp thuận cập nhật điểm.' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Phê duyệt quyết định cuối' }))

    expect(await screen.findByRole('alertdialog')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận quyết định' }))

    await waitFor(() =>
      expect(mocks.review).toHaveBeenCalledWith(regradedAppeal.id, {
        decision: 'APPROVED',
        proposedScore: 8,
        reviewNotes: 'Thẩm định biên bản chấm lại hợp lệ, chấp thuận cập nhật điểm.',
      }),
    )
  })

  it('resets selected lecturerId when switching between two submitted appeals so initial examiner never leaks', async () => {
    const secondSubmittedAppeal: Appeal = {
      ...submittedAppeal,
      id: 'appeal-submitted-2',
      ticketId: 'ticket-2',
      studentCode: 'SE170009',
      studentName: 'Pham Van D',
    }
    mocks.list.mockResolvedValue([submittedAppeal, secondSubmittedAppeal])
    mocks.getAllocationProposal.mockResolvedValue({
      ...sampleProposal,
      totalAppeals: 2,
      items: [
        sampleProposal.items[0],
        {
          appealId: secondSubmittedAppeal.id,
          ticketId: secondSubmittedAppeal.ticketId,
          studentCode: secondSubmittedAppeal.studentCode,
          studentName: secondSubmittedAppeal.studentName,
          sessionId: secondSubmittedAppeal.sessionId,
          sessionTitle: secondSubmittedAppeal.sessionTitle,
          initialExaminerUserId: 'lecturer-2',
          initialExaminerName: 'Giảng Viên Độc Lập',
          proposedLecturerId: null,
          proposedLecturerName: null,
          originalScore: 6.0,
          reason: secondSubmittedAppeal.reason,
        },
      ],
    })

    render(
      <MemoryRouter initialEntries={['/examination-officer/appeals']}>
        <Routes>
          <Route path="/examination-officer/appeals/:appealId?" element={<AppealManagementPage />} />
        </Routes>
      </MemoryRouter>,
    )

    const singleAssignSelect = (await screen.findByLabelText(
      'Chọn giảng viên chấm lại độc lập',
    )) as HTMLSelectElement
    await waitFor(() => expect(singleAssignSelect.value).toBe('lecturer-2'))

    fireEvent.click(screen.getByRole('button', { name: /SE170009/ }))
    await waitFor(() => expect(singleAssignSelect.value).toBe(''))

    const leakedOption = Array.from(singleAssignSelect.querySelectorAll('option')).find(
      (option) => option.value === 'lecturer-2',
    )
    expect(leakedOption).toBeDisabled()
  })

  it('locks proposedScore input as readOnly for ExaminationOfficer deciding REGRADED_BY_LECTURER appeal (EO-07)', async () => {
    mocks.list.mockResolvedValue([regradedAppeal])

    render(
      <MemoryRouter initialEntries={['/examination-officer/appeals']}>
        <Routes>
          <Route path="/examination-officer/appeals/:appealId?" element={<AppealManagementPage />} />
        </Routes>
      </MemoryRouter>,
    )

    const scoreInput = (await screen.findByLabelText(/Điểm đề xuất/i)) as HTMLInputElement
    expect(scoreInput).toHaveAttribute('readonly')
    expect(scoreInput).toBeDisabled()
    expect(scoreInput.value).toBe('8')
  })

  it('syncs disabled proposedScore input and ConfirmDialog summary when same appeal transitions to REGRADED_BY_LECTURER on refresh', async () => {
    const initialAssigned: Appeal = {
      ...assignedAppeal,
      id: 'appeal-sync-1',
      studentCode: 'SE170088',
      studentName: 'Hoang Van E',
      status: 'ASSIGNED_TO_LECTURER',
      proposedScore: null,
      reviewNotes: null,
    }
    const refreshedRegraded: Appeal = {
      ...initialAssigned,
      status: 'REGRADED_BY_LECTURER',
      proposedScore: 8.5,
      reviewNotes: 'Đã nghe lại toàn bộ bản ghi âm và xác nhận đáp án đúng chuẩn CLO3.',
    }

    mocks.list
      .mockResolvedValueOnce([initialAssigned])
      .mockResolvedValueOnce([refreshedRegraded])

    render(
      <MemoryRouter initialEntries={['/examination-officer/appeals']}>
        <Routes>
          <Route path="/examination-officer/appeals/:appealId?" element={<AppealManagementPage />} />
        </Routes>
      </MemoryRouter>,
    )

    expect(await screen.findByText('SE170088')).toBeInTheDocument()
    expect(screen.queryByLabelText(/Điểm đề xuất/i)).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /Làm mới/i }))

    const scoreInput = (await screen.findByLabelText(/Điểm đề xuất/i)) as HTMLInputElement
    expect(scoreInput).toBeDisabled()
    expect(scoreInput.value).toBe('8.5')

    const notesInput = screen.getByLabelText('Ghi chú xử lý') as HTMLTextAreaElement
    expect(notesInput.value).toBe('')
    fireEvent.change(notesInput, {
      target: { value: 'Khảo thí chấp thuận kết quả chấm lại của giảng viên.' },
    })

    fireEvent.click(screen.getByRole('button', { name: 'Phê duyệt quyết định cuối' }))
    const dialog = await screen.findByRole('alertdialog')
    expect(dialog).toHaveTextContent(/Điểm đề xuất: 8\.5/)
  })

  it('M4-1: calls getAllocationProposal(sessionId) for single assignment, filters by eligibleLecturerIds, and enforces remainingQuota against 24 cap', async () => {
    const appealCourseA: Appeal = {
      ...submittedAppeal,
      id: 'appeal-course-a',
      sessionId: 'session-course-a',
      sessionTitle: 'PRN231 · FE',
      studentCode: 'SE170101',
      studentName: 'Nguyen Course A',
    }
    const appealCourseB: Appeal = {
      ...submittedAppeal,
      id: 'appeal-course-b',
      sessionId: 'session-course-b',
      sessionTitle: 'SWD392 · FE',
      studentCode: 'SE170202',
      studentName: 'Tran Course B',
    }
    mocks.list.mockResolvedValue([appealCourseA, appealCourseB])
    mocks.getAllocationProposal.mockImplementation(async (sessionId?: string) => {
      if (sessionId === 'session-course-a') {
        return {
          totalAppeals: 1,
          totalLecturers: 2,
          exceedsStandardQuota: false,
          lecturerSummaries: [
            {
              lecturerId: 'lec-a-ok',
              lecturerName: 'GV Môn A Còn Hạn Mức',
              email: 'a1@fpt.edu.vn',
              assignedCount: 1,
              existingActiveCount: 20,
              remainingQuota: 4,
            },
            {
              lecturerId: 'lec-a-full',
              lecturerName: 'GV Môn A Đủ 24',
              email: 'a2@fpt.edu.vn',
              assignedCount: 0,
              existingActiveCount: 24,
              remainingQuota: 0,
            },
          ],
          items: [
            {
              appealId: appealCourseA.id,
              ticketId: appealCourseA.ticketId,
              studentCode: appealCourseA.studentCode,
              studentName: appealCourseA.studentName,
              sessionId: 'session-course-a',
              sessionTitle: appealCourseA.sessionTitle,
              initialExaminerUserId: null,
              initialExaminerName: null,
              proposedLecturerId: 'lec-a-ok',
              proposedLecturerName: 'GV Môn A Còn Hạn Mức',
              originalScore: 6.5,
              reason: appealCourseA.reason,
              eligibleLecturerIds: ['lec-a-ok', 'lec-a-full'],
            },
          ],
        }
      }
      return {
        totalAppeals: 2,
        totalLecturers: 3,
        exceedsStandardQuota: false,
        lecturerSummaries: [
          {
            lecturerId: 'lec-a-ok',
            lecturerName: 'GV Môn A Còn Hạn Mức',
            email: 'a1@fpt.edu.vn',
            assignedCount: 1,
            existingActiveCount: 20,
            remainingQuota: 4,
          },
          {
            lecturerId: 'lec-a-full',
            lecturerName: 'GV Môn A Đủ 24',
            email: 'a2@fpt.edu.vn',
            assignedCount: 0,
            existingActiveCount: 24,
            remainingQuota: 0,
          },
          {
            lecturerId: 'lec-b-only',
            lecturerName: 'GV Môn B',
            email: 'b1@fpt.edu.vn',
            assignedCount: 1,
            existingActiveCount: 2,
            remainingQuota: 22,
          },
        ],
        items: [
          {
            appealId: appealCourseA.id,
            ticketId: appealCourseA.ticketId,
            studentCode: appealCourseA.studentCode,
            studentName: appealCourseA.studentName,
            sessionId: 'session-course-a',
            sessionTitle: appealCourseA.sessionTitle,
            initialExaminerUserId: null,
            initialExaminerName: null,
            proposedLecturerId: 'lec-a-ok',
            proposedLecturerName: 'GV Môn A Còn Hạn Mức',
            originalScore: 6.5,
            reason: appealCourseA.reason,
            eligibleLecturerIds: ['lec-a-ok', 'lec-a-full'],
          },
          {
            appealId: appealCourseB.id,
            ticketId: 'ticket-2',
            studentCode: appealCourseB.studentCode,
            studentName: appealCourseB.studentName,
            sessionId: 'session-course-b',
            sessionTitle: appealCourseB.sessionTitle,
            initialExaminerUserId: null,
            initialExaminerName: null,
            proposedLecturerId: 'lec-b-only',
            proposedLecturerName: 'GV Môn B',
            originalScore: 6.0,
            reason: appealCourseB.reason,
            eligibleLecturerIds: ['lec-b-only'],
          },
        ],
      }
    })

    render(
      <MemoryRouter initialEntries={['/examination-officer/appeals']}>
        <Routes>
          <Route path="/examination-officer/appeals/:appealId?" element={<AppealManagementPage />} />
        </Routes>
      </MemoryRouter>,
    )

    await waitFor(() =>
      expect(mocks.getAllocationProposal).toHaveBeenCalledWith('session-course-a'),
    )
    const singleSelect = await screen.findByLabelText('Chọn giảng viên chấm lại độc lập')
    await waitFor(() =>
      expect(
        Array.from(singleSelect.querySelectorAll('option')).some((o) => o.value === 'lec-a-ok'),
      ).toBe(true),
    )

    const optionValues = Array.from(singleSelect.querySelectorAll('option')).map((o) => o.value)
    expect(optionValues).not.toContain('lec-b-only')
    const fullOption = Array.from(singleSelect.querySelectorAll('option')).find(
      (o) => o.value === 'lec-a-full',
    )
    expect(fullOption).toBeDisabled()
    expect(fullOption?.textContent).toContain('Đang giữ 24/24 (còn 0)')
    const okOption = Array.from(singleSelect.querySelectorAll('option')).find(
      (o) => o.value === 'lec-a-ok',
    )
    expect(okOption?.textContent).toContain('Đang giữ 20/24 (còn 4)')

    // Batch proposal panel separates eligible lecturers per appeal row and shows existingActiveCount + assignedCount
    fireEvent.click(screen.getByRole('button', { name: /Đề xuất phân bổ tự động/ }))
    expect(await screen.findByText('21/24')).toBeInTheDocument()
    expect(screen.getAllByText(/Đang giữ 20\/24 \(còn 4\)/).length).toBeGreaterThanOrEqual(1)

    const batchSelectB = screen.getByLabelText(
      `Chọn giảng viên chấm lại cho ${appealCourseB.studentCode}`,
    )
    const batchBValues = Array.from(batchSelectB.querySelectorAll('option')).map((o) => o.value)
    expect(batchBValues).toEqual(['', 'lec-b-only'])
  })

  it('M4-2 & M4-8: separates reviewNotes vs decisionNotes, hides assignedToName when assignedTo is null, and keeps evidence read-only after APPROVED', async () => {
    const resolvedAppeal: Appeal = {
      ...regradedAppeal,
      id: 'appeal-approved-1',
      status: 'APPROVED',
      decision: 'APPROVED',
      assignedTo: null,
      assignedToName: 'Tên giám khảo cũ không được hiển thị',
      reviewNotes: 'Biên bản chuyên môn của Giảng viên chấm lại.',
      decisionNotes: 'Quyết định cuối của Cán bộ Khảo thí.',
      resolvedAt: '2026-11-16T10:00:00.000Z',
    }
    mocks.role = 'Instructor'
    mocks.userId = 'lecturer-2'
    mocks.list.mockResolvedValue([resolvedAppeal])

    render(
      <MemoryRouter initialEntries={['/lecturer/appeals']}>
        <Routes>
          <Route path="/lecturer/appeals" element={<AppealManagementPage />} />
          <Route path="/lecturer/appeals/:appealId" element={<AppealManagementPage />} />
        </Routes>
      </MemoryRouter>,
    )

    fireEvent.click(await screen.findByRole('tab', { name: /^Tất cả.*1/ }))
    expect(await screen.findByText(/Biên bản chuyên môn của Giảng viên chấm lại\./)).toBeInTheDocument()
    expect(screen.getByText(/Quyết định cuối của Cán bộ Khảo thí\./)).toBeInTheDocument()
    expect(screen.queryByText(/Tên giám khảo cũ không được hiển thị/)).not.toBeInTheDocument()
    expect(await screen.findByText(/Thí sinh giải thích rõ ràng/)).toBeInTheDocument()
    expect(screen.getByText(/chế độ chỉ đọc/i)).toBeInTheDocument()
  })

  it.each([
    ['ABSENT', 'Vắng thi', 'Vắng thi · Không có bài', ds.dangerChip],
    ['NO_ANSWERS', 'Không làm câu nào', 'Không làm câu nào · 0.00đ', ds.warningChip],
  ])('uses the same %s badge color on the lecturer list and drawer', async (paperStatus, label, detail, tone) => {
    mocks.role = 'Instructor'
    mocks.userId = 'lecturer-2'
    mocks.list.mockResolvedValue([{ ...assignedAppeal, submissionId: null, paperStatus, originalScore: 0 }])
    mocks.getEvidence.mockResolvedValue({
      ...sampleEvidence, hasNoAnswers: paperStatus === 'NO_ANSWERS',
      overrideReason: paperStatus === 'ABSENT' ? '[ABSENT] Vắng thi' : null,
    })
    render(<MemoryRouter initialEntries={['/lecturer/appeals/' + assignedAppeal.id]}>
      <Routes><Route path="/lecturer/appeals/:appealId?" element={<LecturerExamReviewPage />} /></Routes>
    </MemoryRouter>)
    const drawer = within(await screen.findByRole('dialog', { name: 'SE170002 - Tran Thi B' }))
    expect(screen.getByText(label)).toHaveClass(tone)
    expect(await drawer.findByText(detail)).toHaveClass(tone)
  })

  it('labels a surviving whole-paper recording separately from missing answers', async () => {
    mocks.role = 'Instructor'
    mocks.userId = 'lecturer-2'
    mocks.list.mockResolvedValue([{ ...assignedAppeal, submissionId: null }])
    mocks.getEvidence.mockResolvedValue({
      ...sampleEvidence, audioR2Url: '/audio/paper.wav', transcriptWhisper: null,
      missingQuestions: [{
        submissionId: 'missing:q', answerStatus: 'MISSING', examQuestionId: 'q', orderIndex: 1,
        questionContent: 'Nội dung đề', effectiveMaxPoints: 10, maxPoints: 10,
        transcriptWhisper: null, audioR2Url: null, aiScore: null, finalScore: null,
      }],
    })
    render(<MemoryRouter initialEntries={['/lecturer/appeals/' + assignedAppeal.id]}>
      <Routes><Route path="/lecturer/appeals/:appealId?" element={<LecturerExamReviewPage />} /></Routes>
    </MemoryRouter>)
    const drawer = within(await screen.findByRole('dialog', { name: 'SE170002 - Tran Thi B' }))
    expect(await drawer.findByText('Bản ghi âm toàn bài')).toBeInTheDocument()
    expect(drawer.getByText('Chưa ghi nhận câu trả lời của sinh viên.')).toBeInTheDocument()
  })

  it('loads the first scoped appeal on opening and reopening its drawer', async () => {
    mocks.role = 'Instructor'
    mocks.userId = 'lecturer-2'
    mocks.list.mockResolvedValue([{ ...assignedAppeal, targetQuestionId: 'q', targetItemId: 'item', originalScore: 0 }])
    mocks.getEvidence.mockResolvedValue({
      ...sampleEvidence,
      missingQuestions: [{
        submissionId: 'missing:q:item', answerStatus: 'MISSING', examQuestionId: 'q', orderIndex: 3,
        questionItemId: 'item', questionItemOrderIndex: 2, questionItemPrompt: 'Nội dung ý cần đối chiếu',
        questionContent: 'Đề chung', effectiveMaxPoints: 1, maxPoints: 3, confidenceScore: null,
        transcriptWhisper: null, audioR2Url: null, aiScore: null, finalScore: null,
      }],
    })
    render(<MemoryRouter initialEntries={['/lecturer/appeals']}>
      <Routes><Route path="/lecturer/appeals/:appealId?" element={<LecturerExamReviewPage />} /></Routes>
    </MemoryRouter>)

    for (const attempt of [1, 2]) {
      fireEvent.click(await screen.findByRole('button', { name: /Xem đơn/ }))
      const drawer = within(await screen.findByRole('dialog', { name: 'SE170002 - Tran Thi B' }))
      expect(await drawer.findByText('Nội dung ý cần đối chiếu')).toBeInTheDocument()
      expect(drawer.getByText('Chưa ghi nhận câu trả lời của sinh viên.')).toBeInTheDocument()
      expect(drawer.getByRole('button', { name: 'Hoàn tất phúc khảo' })).toBeEnabled()
      expect(mocks.getEvidence).toHaveBeenCalledTimes(attempt)
      fireEvent.click(drawer.getByRole('button', { name: 'Đóng' }))
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    }
  })

  it('retries a failed appeal request and ignores a late response from a different drawer', async () => {
    mocks.role = 'Instructor'
    mocks.userId = 'lecturer-2'
    const second = { ...assignedAppeal, id: 'second', ticketId: 'ticket-2', studentCode: 'SE170099' }
    mocks.list.mockResolvedValue([assignedAppeal, second])
    let resolveFirst!: (value: AuditEvidenceItem) => void
    const pending = new Promise<AuditEvidenceItem>((resolve) => { resolveFirst = resolve })
    mocks.getEvidence.mockImplementationOnce(() => pending)
      .mockRejectedValueOnce(new Error('Network Error'))
      .mockResolvedValueOnce({ ...sampleEvidence, ticketId: second.ticketId, transcriptWhisper: 'Câu trả lời của bài thứ hai' })
    render(<MemoryRouter initialEntries={['/lecturer/appeals/' + assignedAppeal.id]}>
      <Routes><Route path="/lecturer/appeals/:appealId?" element={<LecturerExamReviewPage />} /></Routes>
    </MemoryRouter>)

    await waitFor(() => expect(mocks.getEvidence).toHaveBeenCalledWith(assignedAppeal.id))
    expect(screen.getByText('Đang tải dữ liệu bài thi…')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /SE170099/ }))
    const drawer = within(await screen.findByRole('dialog', { name: 'SE170099 - Tran Thi B' }))
    fireEvent.click(await drawer.findByRole('button', { name: 'Tải lại' }))
    expect(await drawer.findByText('Câu trả lời của bài thứ hai')).toBeInTheDocument()
    expect(mocks.getEvidence.mock.calls.map(([id]) => id)).toEqual([assignedAppeal.id, second.id, second.id])
    await act(async () => { resolveFirst(sampleEvidence) })
    expect(drawer.getByText('Câu trả lời của bài thứ hai')).toBeInTheDocument()
    expect(drawer.queryByText(sampleEvidence.transcriptWhisper!)).toBeNull()
  })

  it('reviews a missing item in its own scope and uses its weighted maximum', async () => {
    mocks.role = 'Instructor'
    mocks.userId = 'lecturer-2'
    mocks.list.mockResolvedValue([{ ...assignedAppeal, targetQuestionId: 'q', targetItemId: 'part-2', originalScore: 0 }])
    mocks.getEvidence.mockResolvedValue({
      ...sampleEvidence,
      missingQuestions: [1, 2].map(n => ({
        submissionId: 'missing:q:part-' + n, answerStatus: 'MISSING', examQuestionId: 'q', orderIndex: 2,
        questionItemId: 'part-' + n, questionItemOrderIndex: n, questionItemPrompt: 'Đề ý ' + n,
        questionContent: 'Đề chung', effectiveMaxPoints: 1.5, maxPoints: 3, confidenceScore: null,
        transcriptWhisper: null, audioR2Url: null, aiScore: null, finalScore: null,
      })),
    })
    render(<MemoryRouter initialEntries={['/lecturer/appeals/' + assignedAppeal.id]}>
      <Routes><Route path="/lecturer/appeals/:appealId?" element={<LecturerExamReviewPage />} /></Routes>
    </MemoryRouter>)
    const drawer = within(await screen.findByRole('dialog', { name: 'SE170002 - Tran Thi B' }))
    expect(await drawer.findByText('Đề ý 2')).toBeInTheDocument()
    expect(drawer.getByText('Chưa ghi nhận câu trả lời')).toHaveClass(ds.pendingChip)
    expect(drawer.queryByText('Đề ý 1')).toBeNull()
    expect(drawer.getByText('Chưa ghi nhận câu trả lời của sinh viên.')).toBeInTheDocument()
    expect(drawer.getByText('Chưa có nhận xét của AI.')).toBeInTheDocument()
    fireEvent.click(drawer.getByRole('button', { name: 'Chỉnh điểm ý 2' }))
    expect(await screen.findByLabelText('Điểm sau phúc khảo')).toHaveAttribute('max', '1.5')
  })

  it('Wave 1B: auto-selects appealed submissionId tab, shows per-question scope badge + inline follow-up, and omits Điểm đề xuất when EO rejects', async () => {
    const perQuestionAppeal: Appeal = {
      ...assignedAppeal,
      id: 'appeal-q2',
      submissionId: 'sub-q2',
      originalScore: 5.5,
    }
    const multiQuestionEvidence: AuditEvidenceItem = {
      ...sampleEvidence,
      ticketId: 'ticket-q2',
      submissionId: 'sub-q1',
      mainSubmissions: [
        {
          submissionId: 'sub-q1',
          examQuestionId: 'eq-1',
          orderIndex: 1,
          questionTitle: 'Câu 1 lý thuyết',
          questionContent: 'Nội dung câu 1',
          questionImageUrl: null,
          questionImageDescription: null,
          audioR2Url: null,
          audioHashSha256: null,
          transcriptWhisper: 'Lời nói câu 1',
          timestampsWhisper: null,
          aiScore: 9.0,
          confidenceScore: 0.92,
          isSuspicious: false,
          suspiciousReason: null,
          finalScore: 9.0,
          cotTrace: 'Phân tích câu 1',
          sectionId: 'sec-1',
          sectionOrderIndex: 1,
          sectionTitle: 'Lý thuyết',
          questionTypeName: 'Lý thuyết',
          maxPoints: 4.0,
          weightedAiScore: 3.6,
          weightedFinalScore: 3.6,
        },
        {
          submissionId: 'sub-q2',
          examQuestionId: 'eq-2',
          orderIndex: 2,
          questionTitle: 'Câu 2 kiến trúc',
          questionContent: 'Nội dung câu 2',
          questionImageUrl: null,
          questionImageDescription: null,
          audioR2Url: null,
          audioHashSha256: null,
          transcriptWhisper: 'Lời nói câu 2 bị phúc khảo',
          timestampsWhisper: null,
          aiScore: 5.5,
          confidenceScore: 0.72,
          isSuspicious: false,
          suspiciousReason: null,
          finalScore: 5.5,
          cotTrace: 'Phân tích câu 2',
          sectionId: 'sec-2',
          sectionOrderIndex: 2,
          sectionTitle: 'Thiết kế',
          questionTypeName: 'Thiết kế',
          maxPoints: 6.0,
          weightedAiScore: 3.3,
          weightedFinalScore: 3.3,
        },
      ],
      followUpItems: [
        {
          submissionId: 'sub-q2-fu1',
          parentSubmissionId: 'sub-q2',
          examQuestionId: 'eq-2',
          followUpIndex: 1,
          followUpPrompt: 'Giải thích thêm cơ chế Outbox?',
          transcriptWhisper: 'Dùng bảng Outbox ghi chung transaction.',
          aiScore: 7.5,
          finalScore: 7.5,
          cotTrace: 'Bổ sung đúng nguyên lý Outbox.',
          audioR2Url: null,
          audioHashSha256: null,
        },
      ],
    }

    mocks.role = 'Instructor'
    mocks.userId = 'lecturer-2'
    mocks.list.mockResolvedValue([perQuestionAppeal])
    mocks.getEvidence.mockResolvedValue(multiQuestionEvidence)

    const review = render(
      <MemoryRouter initialEntries={['/lecturer/appeals/appeal-q2']}>
        <Routes>
          <Route path="/lecturer/appeals/:appealId?" element={<LecturerExamReviewPage />} />
        </Routes>
      </MemoryRouter>,
    )
    const drawer = within(await screen.findByRole('dialog', { name: 'SE170002 - Tran Thi B' }))
    expect(await drawer.findByText('Phần 2: Thiết kế')).toBeInTheDocument()
    expect(drawer.queryByRole('button', { name: 'Phần thi' })).toBeNull()
    expect(drawer.queryByText('Lời nói câu 1')).toBeNull()
    expect(drawer.getByText('Lời nói câu 2 bị phúc khảo')).toBeInTheDocument()
    expect(drawer.getByText('3.30', { selector: 'span' }).parentElement).toHaveTextContent('Điểm câu · 3.30 / 6.00 đ')
    expect(drawer.getByText('Giải thích thêm cơ chế Outbox?')).toBeInTheDocument()
    expect(drawer.queryByRole('spinbutton')).not.toBeInTheDocument()
    const openResult = async () => {
      fireEvent.click(drawer.getByRole('button', { name: 'Hoàn tất phúc khảo' }))
      return within(await screen.findByRole('dialog', { name: 'Kết quả chấm lại' }))
    }
    fireEvent.click(drawer.getByRole('button', { name: 'Chỉnh điểm' }))
    const editor = within(await screen.findByRole('dialog', { name: 'Điều chỉnh điểm' }))
    expect(editor.getByText('Câu 2')).toBeInTheDocument()
    const scoreInput = editor.getByLabelText('Điểm sau phúc khảo')
    expect(scoreInput).toHaveAttribute('max', '6')
    expect(scoreInput).toHaveValue(3.3)
    fireEvent.change(scoreInput, { target: { value: '6.01' } })
    fireEvent.click(editor.getByRole('button', { name: 'Lưu điểm tạm' }))
    expect(editor.getByText(/Điểm phải nằm trong khoảng/)).toBeInTheDocument()
    fireEvent.change(scoreInput, { target: { value: '3.9' } })
    fireEvent.click(editor.getByRole('button', { name: 'Lưu điểm tạm' }))
    const result = await openResult()
    expect(result.queryByRole('spinbutton')).toBeNull()
    fireEvent.click(result.getByRole('button', { name: 'Gửi biên bản & chốt điểm' }))
    expect(result.getByText(/Biên bản cần ít nhất/)).toBeInTheDocument()
    fireEvent.change(result.getByLabelText('Biên bản chấm lại'), { target: { value: 'Đang đối chiếu câu 2' } })
    fireEvent.click(result.getByRole('button', { name: 'Quay lại bài làm' }))
    const reopened = await openResult()
    expect(reopened.getByText(/Điểm sau phúc khảo 3.9/)).toBeInTheDocument()
    expect(reopened.getByLabelText('Biên bản chấm lại')).toHaveValue('Đang đối chiếu câu 2')
    expect(mocks.regrade).not.toHaveBeenCalled()
    fireEvent.click(reopened.getByRole('button', { name: 'Gửi biên bản & chốt điểm' }))
    await waitFor(() => expect(mocks.regrade).toHaveBeenCalledWith('appeal-q2', {
      newScore: 6.5, reviewNotes: 'Đang đối chiếu câu 2',
    }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Kết quả chấm lại' })).not.toBeInTheDocument())
    review.unmount()

    const parent = multiQuestionEvidence.mainSubmissions![1]
    const children = [1, 2].map(n => ({
      ...parent, submissionId: 'child-' + n, questionItemId: 'item-' + n,
      questionItemOrderIndex: n, questionItemPrompt: 'Ý nhỏ ' + n,
      transcriptWhisper: 'Trả lời ý ' + n, effectiveMaxPoints: 3,
    }))
    for (const submissionId of ['sub-q2', 'child-2']) {
      mocks.list.mockResolvedValue([{ ...perQuestionAppeal, submissionId }])
      mocks.getEvidence.mockResolvedValue({ ...multiQuestionEvidence,
        mainSubmissions: [...multiQuestionEvidence.mainSubmissions!, ...children] })
      const scoped = render(
        <MemoryRouter initialEntries={['/lecturer/appeals/appeal-q2']}>
          <Routes><Route path="/lecturer/appeals/:appealId?" element={<LecturerExamReviewPage />} /></Routes>
        </MemoryRouter>,
      )
      const panel = within(await screen.findByRole('dialog', { name: 'SE170002 - Tran Thi B' }))
      if (submissionId === 'sub-q2') {
        expect(await panel.findByText('Trả lời ý 1')).toBeInTheDocument()
        fireEvent.click(panel.getByRole('tab', { name: /Ý 2/ }))
      } else {
        expect(await panel.findByText('Trả lời ý 2')).toBeInTheDocument()
        expect(panel.queryByRole('tab', { name: /Ý 1/ })).toBeNull()
      }
      expect(panel.getByText('Trả lời ý 2')).toBeInTheDocument()
      expect(panel.queryByText('Lời nói câu 1')).toBeNull()
      scoped.unmount()
    }
    mocks.list.mockResolvedValue([perQuestionAppeal])
    mocks.getEvidence.mockResolvedValue(multiQuestionEvidence)

    const { unmount } = render(
      <MemoryRouter initialEntries={['/lecturer/appeals']}>
        <Routes>
          <Route path="/lecturer/appeals" element={<AppealManagementPage />} />
          <Route path="/lecturer/appeals/:appealId" element={<AppealManagementPage />} />
        </Routes>
      </MemoryRouter>,
    )

    // Tự động chọn Câu 2 và hiển thị badge phạm vi + câu phụ inline
    expect(await screen.findByText('Phúc khảo riêng Câu 2 — thang 10')).toBeInTheDocument()
    expect(screen.getByText('Lời nói câu 2 bị phúc khảo')).toBeInTheDocument()
    expect(screen.getByText(/Giải thích thêm cơ chế Outbox\?/)).toBeInTheDocument()
    expect(screen.getByLabelText(/Điểm chấm lại \(Câu 2 — thang 10\)/i)).toBeInTheDocument()
    unmount()

    // Kiểm tra phía EO khi chọn REJECTED: ConfirmDialog không hiện "Điểm đề xuất:"
    mocks.role = 'ExaminationOfficer'
    mocks.userId = 'eo-1'
    mocks.list.mockResolvedValue([regradedAppeal])
    mocks.getEvidence.mockResolvedValue(sampleEvidence)

    render(
      <MemoryRouter initialEntries={['/examination-officer/appeals']}>
        <Routes>
          <Route path="/examination-officer/appeals/:appealId?" element={<AppealManagementPage />} />
        </Routes>
      </MemoryRouter>,
    )

    expect(await screen.findByText('SE170003')).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Quyết định của Khảo thí'), {
      target: { value: 'REJECTED' },
    })
    fireEvent.change(screen.getByLabelText('Ghi chú xử lý'), {
      target: { value: 'Từ chối cập nhật điểm, giữ nguyên điểm gốc.' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Phê duyệt quyết định cuối' }))
    const confirmDialog = await screen.findByRole('alertdialog')
    expect(confirmDialog).toHaveTextContent(/Quyết định: Từ chối/)
    expect(confirmDialog).not.toHaveTextContent(/Điểm đề xuất:/)
    expect(confirmDialog).not.toHaveTextContent(/BƯỚC 5/i)
  })

  it('Wave 2C: formats deterministic appeal GUID with last 8 chars + studentCode and prevents duplicate Phần 1: Phần 1: section badge', async () => {
    const seededAppeal: Appeal = {
      ...assignedAppeal,
      id: '00000000-0000-4000-8000-000000000401',
      studentCode: 'SE170001',
      studentName: 'Nguyen Van A',
    }
    mocks.role = 'Instructor'
    mocks.userId = 'lecturer-2'
    mocks.list.mockResolvedValue([seededAppeal])
    mocks.getEvidence.mockResolvedValue({
      ...sampleEvidence,
      sectionOrderIndex: 1,
      sectionTitle: 'Phần 1: Kiến trúc hệ thống',
    })

    render(
      <MemoryRouter initialEntries={['/lecturer/appeals']}>
        <Routes>
          <Route path="/lecturer/appeals" element={<AppealManagementPage />} />
        </Routes>
      </MemoryRouter>,
    )

    expect(await screen.findByText('Chi tiết đơn #00000401 · SE170001')).toBeInTheDocument()
    expect(screen.queryByText(/#00000000/)).toBeNull()
    expect(await screen.findByText('Phần 1: Kiến trúc hệ thống')).toBeInTheDocument()
    expect(screen.queryByText(/Phần 1:\s*Phần 1/)).toBeNull()
  })

  it('defaults to Cần xử lý tab with live counters, selects actionable appeal first, and falls back to Tất cả when Cần xử lý is 0', async () => {
    const approvedAppeal: Appeal = {
      ...regradedAppeal,
      id: 'appeal-approved-9',
      studentCode: 'SE170999',
      studentName: 'Lê Đã Xong',
      status: 'APPROVED',
      decision: 'APPROVED',
    }
    mocks.role = 'ExaminationOfficer'
    mocks.userId = 'eo-1'
    mocks.list.mockResolvedValue([approvedAppeal, submittedAppeal, regradedAppeal])

    const { unmount } = render(
      <MemoryRouter initialEntries={['/examination-officer/appeals']}>
        <Routes>
          <Route path="/examination-officer/appeals" element={<AppealManagementPage />} />
        </Routes>
      </MemoryRouter>,
    )

    // Actionable tab is active with count = 2 (REGRADED_BY_LECTURER + SUBMITTED_TO_EXAM_OFFICE), hiding APPROVED
    expect(await screen.findByText('SE170003')).toBeInTheDocument()
    const actionTab = screen.getByRole('tab', { name: /Cần xử lý/i })
    expect(actionTab).toHaveAttribute('aria-selected', 'true')
    expect(actionTab).toHaveTextContent('2')
    expect(screen.queryByText('SE170999')).not.toBeInTheDocument()
    unmount()

    // When Cần xử lý === 0 but other appeals exist, auto-switches to Tất cả
    mocks.list.mockResolvedValue([approvedAppeal])
    render(
      <MemoryRouter initialEntries={['/examination-officer/appeals']}>
        <Routes>
          <Route path="/examination-officer/appeals" element={<AppealManagementPage />} />
        </Routes>
      </MemoryRouter>,
    )

    expect(await screen.findByText('SE170999')).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: /Tất cả/i })).toHaveAttribute('aria-selected', 'true')
  })

  it('Phase 2: wires inline AppealManagementPage timelineMarkers + HighlightedTranscript, click-to-seek, and disables inline keyboard shortcuts when drawer/dialogs are open', async () => {
    const originalFetch = globalThis.fetch
    globalThis.fetch = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response(new ArrayBuffer(8), { status: 200 }))

    const timelineEvidence: AuditEvidenceItem = {
      ...sampleEvidence,
      audioR2Url: 'https://r2.example.com/inline-appeal.webm',
      transcriptWhisper:
        'Thí sinh giải thích rõ ràng vòng đời Scoped và Transient trong DI container.',
      timelineMarkers: [
        {
          startSec: 7,
          endSec: 16,
          kind: 'RUBRIC_MATCH',
          label: 'Khớp tiêu chí: Dependency Injection',
          criterionId: 'crit-di',
          criterionName: 'Dependency Injection',
          severity: 'info',
          quote: 'vòng đời Scoped và Transient',
        },
      ],
      followUpItems: [
        {
          submissionId: 'fu-inline-1',
          followUpIndex: 1,
          followUpPrompt: 'Nêu sự khác biệt với Singleton?',
          transcriptWhisper: 'Singleton sống suốt vòng đời ứng dụng.',
          audioR2Url: 'https://r2.example.com/inline-appeal-fu1.webm',
          audioHashSha256: 'd'.repeat(64),
          aiScore: 8.0,
          finalScore: 8.0,
          cotTrace: 'Đúng.',
          timelineMarkers: [
            {
              startSec: 3,
              endSec: 8,
              kind: 'SILENCE_GAP',
              label: 'Khoảng lặng (8.5s)',
              severity: 'medium',
            },
          ],
        },
      ],
    }

    mocks.role = 'Instructor'
    mocks.userId = 'lecturer-2'
    mocks.list.mockResolvedValue([assignedAppeal])
    mocks.getEvidence.mockResolvedValue(timelineEvidence)

    try {
      const { container } = render(
        <MemoryRouter initialEntries={['/lecturer/appeals']}>
          <Routes>
            <Route path="/lecturer/appeals" element={<AppealManagementPage />} />
          </Routes>
        </MemoryRouter>,
      )

      expect(await screen.findByText('Khớp Rubric (1)')).toBeInTheDocument()
      expect(screen.getByText('Khoảng lặng / AI nghi ngờ (1)')).toBeInTheDocument()

      const audios = container.querySelectorAll('audio')
      expect(audios.length).toBe(2)
      const primaryAudio = audios[0] as HTMLAudioElement
      Object.defineProperty(primaryAudio, 'duration', { configurable: true, value: 45 })
      let primaryPaused = true
      Object.defineProperty(primaryAudio, 'paused', {
        configurable: true,
        get: () => primaryPaused,
      })
      const primaryPlaySpy = vi.spyOn(primaryAudio, 'play').mockImplementation(async () => {
        primaryPaused = false
      })
      const followUpAudio = audios[1] as HTMLAudioElement
      const followUpPlaySpy = vi.spyOn(followUpAudio, 'play').mockResolvedValue(undefined)
      fireEvent.loadedMetadata(primaryAudio)

      // Click marker chip on primary inline Waveform -> highlights transcript & seeks to 7s
      const markerLists = screen.getAllByRole('list', {
        name: 'Danh sách mốc bằng chứng thông minh',
      })
      fireEvent.click(
        within(markerLists[0]).getByRole('button', {
          name: /00:07.*Khớp tiêu chí: Dependency Injection/i,
        }),
      )
      await waitFor(() => expect(primaryAudio.currentTime).toBe(7))
      const highlightMark = screen.getByTestId('transcript-highlight')
      expect(highlightMark).toHaveTextContent('vòng đời Scoped và Transient')

      // Click highlighted transcript button -> re-seeks & plays primary Waveform
      primaryAudio.currentTime = 0
      primaryPlaySpy.mockClear()
      fireEvent.click(within(highlightMark).getByRole('button'))
      await waitFor(() => expect(primaryAudio.currentTime).toBe(7))
      expect(primaryPlaySpy).toHaveBeenCalled()

      // Primary keyboard shortcut works when drawer/dialogs are closed, and follow-up player does NOT listen
      primaryPaused = true
      primaryPlaySpy.mockClear()
      fireEvent.keyDown(window, { key: ' ', code: 'Space' })
      expect(primaryPlaySpy).toHaveBeenCalledTimes(1)
      expect(followUpPlaySpy).not.toHaveBeenCalled()

      // Open drawer -> inline primary Waveform shortcuts must be disabled so it doesn't collide with drawer player
      fireEvent.click(screen.getByRole('button', { name: /Mở ngăn bằng chứng đầy đủ/i }))
      expect(await screen.findByRole('dialog', { name: 'Hồ sơ bằng chứng phúc khảo' })).toBeInTheDocument()

      primaryPaused = true
      primaryPlaySpy.mockClear()
      fireEvent.keyDown(window, { key: 'ArrowRight' })
      expect(primaryAudio.currentTime).toBe(7)
    } finally {
      globalThis.fetch = originalFetch
    }
  })

  it('clears stale inline timelineSelection and transcript highlight when switching Q1 -> Q2 -> Q1', async () => {
    const originalFetch = globalThis.fetch
    globalThis.fetch = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response(new ArrayBuffer(8), { status: 200 }))

    const multiQuestionTimelineEvidence: AuditEvidenceItem = {
      ...sampleEvidence,
      mainSubmissions: [
        {
          submissionId: 'sub-inline-q1',
          examQuestionId: 'eq-1',
          orderIndex: 1,
          questionTitle: 'Câu 1',
          questionContent: 'Nội dung câu 1',
          questionImageUrl: null,
          questionImageDescription: null,
          audioR2Url: 'https://r2.example.com/inline-q1.webm',
          audioHashSha256: 'a'.repeat(64),
          transcriptWhisper: 'Nội dung trả lời câu 1 về SOLID.',
          timestampsWhisper: null,
          aiScore: 7.0,
          confidenceScore: 0.88,
          isSuspicious: false,
          suspiciousReason: null,
          finalScore: 7.0,
          cotTrace: 'Đạt.',
          sectionId: 'sec-1',
          sectionOrderIndex: 1,
          sectionTitle: 'Phần 1',
          questionTypeName: 'Vấn đáp chuẩn',
          maxPoints: 5,
          weightedAiScore: 3.5,
          weightedFinalScore: 3.5,
          timelineMarkers: [
            {
              startSec: 5,
              endSec: 12,
              kind: 'RUBRIC_MATCH',
              label: 'Khớp tiêu chí: SOLID',
              criterionId: 'crit-solid',
              criterionName: 'SOLID',
              severity: 'info',
              quote: 'câu 1 về SOLID.',
            },
          ],
        },
        {
          submissionId: 'sub-inline-q2',
          examQuestionId: 'eq-2',
          orderIndex: 2,
          questionTitle: 'Câu 2',
          questionContent: 'Nội dung câu 2',
          questionImageUrl: null,
          questionImageDescription: null,
          audioR2Url: 'https://r2.example.com/inline-q2.webm',
          audioHashSha256: 'b'.repeat(64),
          transcriptWhisper: 'Nội dung trả lời câu 2.',
          timestampsWhisper: null,
          aiScore: 7.0,
          confidenceScore: 0.88,
          isSuspicious: false,
          suspiciousReason: null,
          finalScore: 7.0,
          cotTrace: 'Ổn.',
          sectionId: 'sec-2',
          sectionOrderIndex: 2,
          sectionTitle: 'Phần 2',
          questionTypeName: 'Vấn đáp chuẩn',
          maxPoints: 5,
          weightedAiScore: 3.5,
          weightedFinalScore: 3.5,
          timelineMarkers: [],
        },
      ],
    }

    mocks.role = 'Instructor'
    mocks.userId = 'lecturer-2'
    mocks.list.mockResolvedValue([assignedAppeal])
    mocks.getEvidence.mockResolvedValue(multiQuestionTimelineEvidence)

    try {
      render(
        <MemoryRouter initialEntries={['/lecturer/appeals']}>
          <Routes>
            <Route path="/lecturer/appeals" element={<AppealManagementPage />} />
          </Routes>
        </MemoryRouter>,
      )

      const markerList = await screen.findByRole('list', {
        name: 'Danh sách mốc bằng chứng thông minh',
      })
      fireEvent.click(
        within(markerList).getByRole('button', { name: /00:05.*Khớp tiêu chí: SOLID/i }),
      )
      expect(screen.getByTestId('active-timeline-marker-detail')).toBeInTheDocument()
      expect(screen.getByTestId('transcript-highlight')).toHaveTextContent('câu 1 về SOLID.')

      fireEvent.click(screen.getByRole('tab', { name: /Câu 2/i }))
      expect(screen.getByText('Nội dung trả lời câu 2.')).toBeInTheDocument()
      fireEvent.click(screen.getByRole('tab', { name: /Câu 1/i }))

      expect(screen.queryByTestId('active-timeline-marker-detail')).not.toBeInTheDocument()
      expect(screen.queryByTestId('transcript-highlight')).not.toBeInTheDocument()
    } finally {
      globalThis.fetch = originalFetch
    }
  })

  it('filters appeals by course / exam session via FilterDropMenu and updates selected detail', async () => {
    const appealPrn: Appeal = {
      ...submittedAppeal,
      id: 'appeal-prn-1',
      sessionId: 'session-prn',
      sessionTitle: 'PRN231 · FE',
      studentCode: 'SE170301',
      studentName: 'Nguyen PRN',
    }
    const appealSwp: Appeal = {
      ...submittedAppeal,
      id: 'appeal-swp-1',
      sessionId: 'session-swp',
      sessionTitle: 'SWP391 · FE',
      studentCode: 'SE170302',
      studentName: 'Tran SWP',
    }
    mocks.role = 'ExaminationOfficer'
    mocks.userId = 'eo-1'
    mocks.list.mockResolvedValue([appealPrn, appealSwp])

    render(
      <MemoryRouter initialEntries={['/examination-officer/appeals']}>
        <Routes>
          <Route path="/examination-officer/appeals/:appealId?" element={<AppealManagementPage />} />
        </Routes>
      </MemoryRouter>,
    )

    expect(await screen.findByText('SE170301')).toBeInTheDocument()
    expect(screen.getByText('SE170302')).toBeInTheDocument()

    // Chọn đơn A để cập nhật URL /:appealId, sau đó lọc sang môn SWP391
    fireEvent.click(screen.getByRole('button', { name: /SE170301/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Lọc theo môn / kỳ thi' }))
    fireEvent.click(await screen.findByRole('option', { name: /SWP391 · FE \(1\)/ }))

    expect(screen.getByText('SE170302')).toBeInTheDocument()
    expect(screen.queryByText('SE170301')).not.toBeInTheDocument()
    expect(screen.getByText(/Chi tiết đơn #al-swp-1 · SE170302/)).toBeInTheDocument()

    // Bấm Làm mới phải giữ nguyên bộ lọc môn SWP391 & đơn SE170302, không nhảy ngược về SE170301
    const callsBeforeRefresh = mocks.list.mock.calls.length
    fireEvent.click(screen.getByRole('button', { name: /Làm mới/i }))
    await waitFor(() => expect(mocks.list.mock.calls.length).toBeGreaterThan(callsBeforeRefresh))
    expect(screen.getByText('SE170302')).toBeInTheDocument()
    expect(screen.queryByText('SE170301')).not.toBeInTheDocument()
    expect(screen.getByText(/Chi tiết đơn #al-swp-1 · SE170302/)).toBeInTheDocument()
  })

  it('resets stale sessionFilter to ALL after refresh when previously selected session disappears from mergedList', async () => {
    const appealPrn: Appeal = {
      ...submittedAppeal,
      id: 'appeal-stale-prn',
      sessionId: 'session-prn',
      sessionTitle: 'PRN231 · FE',
      studentCode: 'SE170401',
      studentName: 'Nguyen PRN',
    }
    const appealSwp: Appeal = {
      ...submittedAppeal,
      id: 'appeal-stale-swp',
      sessionId: 'session-swp',
      sessionTitle: 'SWP391 · FE',
      studentCode: 'SE170402',
      studentName: 'Tran SWP',
    }
    mocks.role = 'ExaminationOfficer'
    mocks.userId = 'eo-1'
    mocks.list
      .mockResolvedValueOnce([appealPrn, appealSwp])
      .mockResolvedValueOnce([appealSwp])

    render(
      <MemoryRouter initialEntries={['/examination-officer/appeals']}>
        <Routes>
          <Route path="/examination-officer/appeals/:appealId?" element={<AppealManagementPage />} />
        </Routes>
      </MemoryRouter>,
    )

    expect(await screen.findByText('SE170401')).toBeInTheDocument()
    expect(screen.getByText('SE170402')).toBeInTheDocument()

    // Select PRN231 · FE so only SE170401 is visible
    fireEvent.click(screen.getByRole('button', { name: 'Lọc theo môn / kỳ thi' }))
    fireEvent.click(await screen.findByRole('option', { name: /PRN231 · FE \(1\)/ }))
    expect(screen.getByText('SE170401')).toBeInTheDocument()
    expect(screen.queryByText('SE170402')).not.toBeInTheDocument()

    // Refresh returns only SWP391 -> stale sessionFilter resets to ALL so SWP391 is shown instead of stuck empty
    fireEvent.click(screen.getByRole('button', { name: /Làm mới/i }))
    expect(await screen.findByText('SE170402')).toBeInTheDocument()
    expect(screen.queryByText('SE170401')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Lọc theo môn / kỳ thi' })).toHaveTextContent(
      'Tất cả môn / kỳ thi',
    )
  })

  it('allows clearing filters from the toolbar without duplicate empty state actions', async () => {
    const appealPrn: Appeal = {
      ...submittedAppeal,
      id: 'appeal-clear-prn',
      sessionId: 'session-prn',
      sessionTitle: 'PRN231 · FE',
      studentCode: 'SE170501',
      studentName: 'Nguyen Clear A',
    }
    const appealSwp: Appeal = {
      ...submittedAppeal,
      id: 'appeal-clear-swp',
      sessionId: 'session-swp',
      sessionTitle: 'SWP391 · FE',
      studentCode: 'SE170502',
      studentName: 'Tran Clear B',
    }
    mocks.role = 'ExaminationOfficer'
    mocks.userId = 'eo-1'
    mocks.list.mockResolvedValue([appealPrn, appealSwp])

    render(
      <MemoryRouter initialEntries={['/examination-officer/appeals']}>
        <Routes>
          <Route path="/examination-officer/appeals/:appealId?" element={<AppealManagementPage />} />
        </Routes>
      </MemoryRouter>,
    )

    expect(await screen.findByText('SE170501')).toBeInTheDocument()
    expect(screen.getByText('SE170502')).toBeInTheDocument()

    // Apply session, status, and search filters simultaneously to reach 0 matches
    fireEvent.click(screen.getByRole('button', { name: 'Lọc theo môn / kỳ thi' }))
    fireEvent.click(await screen.findByRole('option', { name: /PRN231 · FE \(1\)/ }))
    const statusSelect = screen.getByLabelText('Lọc trạng thái đơn phúc khảo') as HTMLSelectElement
    fireEvent.change(statusSelect, { target: { value: 'APPROVED' } })
    const searchInput = screen.getByPlaceholderText(/Tìm MSSV/i) as HTMLInputElement
    fireEvent.change(searchInput, { target: { value: 'KHONG_TON_TAI' } })

    expect(await screen.findByText('Chưa có đơn phúc khảo')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Xóa bộ lọc' })).toBeNull()
    fireEvent.change(searchInput, { target: { value: '' } })
    fireEvent.change(statusSelect, { target: { value: '' } })
    fireEvent.click(screen.getByRole('button', { name: 'Lọc theo môn / kỳ thi' }))
    fireEvent.click(await screen.findByRole('option', { name: /Tất cả môn/ }))

    expect(searchInput.value).toBe('')
    expect(statusSelect.value).toBe('')
    expect(screen.getByRole('button', { name: 'Lọc theo môn / kỳ thi' })).toHaveTextContent(
      'Tất cả môn / kỳ thi',
    )
    expect(await screen.findByText('SE170501')).toBeInTheDocument()
    expect(screen.getByText('SE170502')).toBeInTheDocument()
  })

  it('does not double-fetch appeals or remount WaveformPlayer when clicking an appeal or refreshing with cloned objects', async () => {
    mocks.role = 'ExaminationOfficer'
    mocks.userId = 'eo-1'
    mocks.list.mockImplementation(async () => [
      { ...submittedAppeal, id: 'appeal-clone-1', studentCode: 'SE170601', studentName: 'Clone A' },
      { ...submittedAppeal, id: 'appeal-clone-2', studentCode: 'SE170602', studentName: 'Clone B' },
    ])
    mocks.getEvidence.mockResolvedValue(sampleEvidence)

    render(
      <MemoryRouter initialEntries={['/examination-officer/appeals']}>
        <Routes>
          <Route path="/examination-officer/appeals/:appealId?" element={<AppealManagementPage />} />
        </Routes>
      </MemoryRouter>,
    )

    expect(await screen.findByText('SE170601')).toBeInTheDocument()
    await waitFor(() => expect(mocks.getEvidence).toHaveBeenCalledTimes(1))
    expect(mocks.list).toHaveBeenCalledTimes(1)

    // Clicking appeal #2 navigates locally and fetches evidence once without re-calling list()
    fireEvent.click(screen.getByRole('button', { name: /SE170602/ }))
    await waitFor(() => expect(mocks.getEvidence).toHaveBeenCalledWith('appeal-clone-2'))
    expect(mocks.list).toHaveBeenCalledTimes(1)

    // Clicking Làm mới returns fresh cloned objects with same ID -> must NOT re-fetch evidence / remount WaveformPlayer
    const evidenceCallsBeforeRefresh = mocks.getEvidence.mock.calls.length
    fireEvent.click(screen.getByRole('button', { name: /Làm mới/i }))
    await waitFor(() => expect(mocks.list).toHaveBeenCalledTimes(2))
    expect(mocks.getEvidence).toHaveBeenCalledTimes(evidenceCallsBeforeRefresh)
  })

  it('R2.3 & R2.1: renders Đã chốt điểm on embedded APPROVED badge, dedupes identical reviewNotes/decisionNotes, and omits BƯỚC 5 in legacy EO ConfirmDialog', async () => {
    const duplicateNoteText = 'Biên bản chấm lại và kết quả trùng nội dung.'
    const approvedDuplicateAppeal: Appeal = {
      ...regradedAppeal,
      id: 'appeal-approved-dedupe',
      status: 'APPROVED',
      decision: 'APPROVED',
      assignedTo: 'lecturer-2',
      assignedToName: 'Giảng viên B',
      reviewNotes: duplicateNoteText,
      decisionNotes: `  ${duplicateNoteText}  `,
      resolvedAt: '2026-11-16T10:00:00.000Z',
    }

    mocks.role = 'Instructor'
    mocks.userId = 'lecturer-2'
    mocks.list.mockResolvedValue([approvedDuplicateAppeal])

    const embeddedRender = render(
      <MemoryRouter initialEntries={['/lecturer/appeals/appeal-approved-dedupe']}>
        <Routes>
          <Route path="/lecturer/appeals/:appealId?" element={<LecturerExamReviewPage />} />
        </Routes>
      </MemoryRouter>,
    )

    fireEvent.click(await screen.findByRole('tab', { name: /Tất cả/ }))
    const rowButton = await screen.findByRole('button', { name: /SE170003/ })
    expect(within(rowButton).getByText('Đã chốt điểm')).toBeInTheDocument()
    expect(within(rowButton).queryByText('Đã chấp thuận')).not.toBeInTheDocument()

    fireEvent.click(rowButton)
    const drawer = await screen.findByRole('dialog', { name: 'SE170003 - Le Van C' })
    expect(within(drawer).getByText('Biên bản chấm lại')).toBeInTheDocument()
    expect(within(drawer).queryByText('Kết quả / nhận xét phúc khảo')).not.toBeInTheDocument()
    expect(within(drawer).getAllByText(duplicateNoteText)).toHaveLength(1)
    embeddedRender.unmount()

    // Standalone view also dedupes identical decisionNotes === reviewNotes
    const standaloneRender = render(
      <MemoryRouter initialEntries={['/lecturer/appeals']}>
        <Routes>
          <Route path="/lecturer/appeals/:appealId?" element={<AppealManagementPage />} />
        </Routes>
      </MemoryRouter>,
    )

    fireEvent.click(await screen.findByRole('tab', { name: /^Tất cả.*1/ }))
    expect(await screen.findByText('Biên bản chấm lại của Giảng viên:')).toBeInTheDocument()
    expect(screen.queryByText('Kết quả / nhận xét phúc khảo:')).not.toBeInTheDocument()
    expect(screen.getAllByText(duplicateNoteText)).toHaveLength(1)
    standaloneRender.unmount()

    // Legacy EO ConfirmDialog must not show "BƯỚC 5"
    mocks.role = 'ExaminationOfficer'
    mocks.userId = 'eo-1'
    mocks.list.mockResolvedValue([regradedAppeal])
    render(
      <MemoryRouter initialEntries={['/examination-officer/appeals']}>
        <Routes>
          <Route path="/examination-officer/appeals/:appealId?" element={<AppealManagementPage />} />
        </Routes>
      </MemoryRouter>,
    )

    expect(await screen.findByText('SE170003')).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Ghi chú xử lý'), {
      target: { value: 'Xác nhận cập nhật điểm cho đơn tồn cũ.' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Phê duyệt quyết định cuối' }))
    const confirmDialog = await screen.findByRole('alertdialog')
    expect(confirmDialog).not.toHaveTextContent(/BƯỚC 5/i)
    expect(confirmDialog).toHaveTextContent(/ĐƠN TỒN CŨ/i)
  })

  it('uses scoreMaximum ?? 10 fallback in validation instead of rendering 0 - null', async () => {
    mocks.role = 'Instructor'
    mocks.userId = 'lecturer-2'
    mocks.list.mockResolvedValue([
      {
        ...assignedAppeal,
        id: 'appeal-max-fallback',
        submissionId: 'sub-missing-max',
      },
    ])
    mocks.getEvidence.mockResolvedValue(sampleEvidence)

    render(
      <MemoryRouter initialEntries={['/lecturer/appeals']}>
        <Routes>
          <Route path="/lecturer/appeals" element={<AppealManagementPage />} />
        </Routes>
      </MemoryRouter>,
    )

    expect(await screen.findByText('SE170002')).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText(/Điểm chấm lại/i), { target: { value: '11' } })
    fireEvent.change(screen.getByLabelText('Ghi chú xử lý'), {
      target: { value: 'Kiểm tra giới hạn điểm tối đa theo quy chế chấm lại.' },
    })
    fireEvent.click(screen.getByRole('button', { name: /Gửi biên bản/ }))

    expect(await screen.findByText('Điểm phải nằm trong khoảng 0 – 10.')).toBeInTheDocument()
    expect(screen.queryByText(/0 – null/i)).not.toBeInTheDocument()
  })

  it('disables initialAuditorUserId alongside initialExaminerUserId in single-assign lecturer dropdown', async () => {
    mocks.role = 'ExaminationOfficer'
    mocks.userId = 'eo-1'
    mocks.list.mockResolvedValue([
      {
        ...submittedAppeal,
        id: 'appeal-auditor-guard',
        initialExaminerUserId: 'lecturer-initial',
        initialAuditorUserId: 'lecturer-auditor',
      },
    ])
    mocks.getAllocationProposal.mockResolvedValue({
      ...sampleProposal,
      lecturerSummaries: [
        { lecturerId: 'lecturer-initial', lecturerName: 'Giám Khảo Đầu', email: 'gk@fpt.edu.vn', assignedCount: 0, existingActiveCount: 0, remainingQuota: 24 },
        { lecturerId: 'lecturer-auditor', lecturerName: 'Giảng Viên Hậu Kiểm Đầu', email: 'hk@fpt.edu.vn', assignedCount: 0, existingActiveCount: 0, remainingQuota: 24 },
        { lecturerId: 'lecturer-clean', lecturerName: 'Giảng Viên Độc Lập', email: 'dl@fpt.edu.vn', assignedCount: 0, existingActiveCount: 0, remainingQuota: 24 },
      ],
      items: [
        {
          appealId: 'appeal-auditor-guard',
          ticketId: 'ticket-1',
          studentCode: 'SE170001',
          studentName: 'Nguyen Van A',
          sessionId: 'session-1',
          sessionTitle: 'PRN231 · FE',
          initialExaminerUserId: 'lecturer-initial',
          initialExaminerName: 'Giám Khảo Đầu',
          proposedLecturerId: 'lecturer-clean',
          proposedLecturerName: 'Giảng Viên Độc Lập',
          originalScore: 6.5,
          reason: 'Xin chấm lại.',
        },
      ],
    })

    render(
      <MemoryRouter initialEntries={['/examination-officer/appeals']}>
        <Routes>
          <Route path="/examination-officer/appeals" element={<AppealManagementPage />} />
        </Routes>
      </MemoryRouter>,
    )

    const select = (await screen.findByLabelText('Chọn giảng viên chấm lại độc lập')) as HTMLSelectElement
    await waitFor(() => {
      const auditorOption = within(select).getByRole('option', {
        name: /Giảng Viên Hậu Kiểm Đầu.*Giảng viên hậu kiểm đầu/i,
      }) as HTMLOptionElement
      expect(auditorOption.disabled).toBe(true)
    })
    const examinerOption = within(select).getByRole('option', {
      name: /Giám Khảo Đầu.*Giám khảo đầu/i,
    }) as HTMLOptionElement
    const cleanOption = within(select).getByRole('option', {
      name: /Giảng Viên Độc Lập/i,
    }) as HTMLOptionElement
    expect(examinerOption.disabled).toBe(true)
    expect(cleanOption.disabled).toBe(false)
  })
})
