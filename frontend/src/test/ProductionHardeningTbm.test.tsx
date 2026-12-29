import { Sidebar } from '@/components/layout/Sidebar'
import { cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { ExamAssignmentRows } from '@/components/official-exams/ExamPreparationLists'
import { ExamAssignmentEditDialog } from '@/components/official-exams/ExamPreparationDialogs'
import { ExamPaperReviewDrawer } from '@/components/official-exams/ExamPaperReviewDrawer'
import { CourseBankCurationPanel } from '@/components/official-exams/CourseBankCurationPanel'
import DepartmentCoursesPage from '@/pages/lecturer/DepartmentCoursesPage'
import DepartmentCourseDetailPage from '@/pages/lecturer/DepartmentCourseDetailPage'
import { CourseConfigurationDialog } from '@/pages/lecturer/CourseConfigurationDialog'
import DepartmentCourseClosPage from '@/pages/lecturer/DepartmentCourseClosPage'
import QuestionReviewRequestsPage from '@/pages/department-head/QuestionReviewRequestsPage'
import { ExamPreparationPage } from '@/pages/department-head/ExamPreparationPage'
import { useExamPreparationDetail } from '@/hooks/useExamPreparationDetail'
import { formatSectionHeading, preparationError } from '@/lib/examPreparation'
import { courseCloService } from '@/services/courseClo.service'
import { courseService } from '@/services/course.service'
import { classService } from '@/services/class.service'
import { lecturerAssignmentService } from '@/services/lecturerAssignment.service'
import { questionReviewRequestService } from '@/services/questionReviewRequest.service'
import { examPreparationService } from '@/services/examPreparation.service'
import { officialExamService } from '@/services/officialExam.service'
import type {
  ExamAuthoringAssignment,
  ExamBlueprint,
  ExamPaper,
  ExamPreparation,
} from '@/types/examPreparation.types'

vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ user: { id: 'head-1', role: 'DepartmentHead' } }),
}))

vi.mock('@/services/courseClo.service', () => ({
  courseCloService: {
    getManagedCourses: vi.fn(),
    getCurrentSemesterManagedCourses: vi.fn(),
    list: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    remove: vi.fn(),
  },
}))

vi.mock('@/services/course.service', () => ({
  courseService: {
    getConfiguration: vi.fn(),
    updateConfiguration: vi.fn(),
    getLecturerCourses: vi.fn(),
  },
}))

vi.mock('@/services/class.service', () => ({
  classService: {
    listSemesters: vi.fn(),
  },
}))

vi.mock('@/services/lecturerAssignment.service', () => ({
  lecturerAssignmentService: {
    offerings: vi.fn(),
    assignments: vi.fn(),
  },
}))

vi.mock('@/services/questionReviewRequest.service', () => ({
  questionReviewRequestService: {
    list: vi.fn(),
    detail: vi.fn(),
    decide: vi.fn(),
  },
}))

vi.mock('@/services/examPreparation.service', () => ({
  examPreparationService: {
    list: vi.fn(),
    papers: vi.fn(),
    blueprint: vi.fn(),
    getBankCurationCandidates: vi.fn(),
    updateAssignment: vi.fn(),
    similarity: vi.fn(),
    history: vi.fn(),
    bankCandidates: vi.fn(),
  },
}))

vi.mock('@/services/officialExam.service', () => ({
  officialExamService: {
    getSessions: vi.fn(),
  },
}))

const sampleBlueprint: ExamBlueprint = {
  id: 'struct-1',
  name: 'Khung đề PRN231',
  totalQuestions: 3,
  durationMinutes: 30,
  easyCount: 1,
  mediumCount: 1,
  hardCount: 1,
  cloIds: ['clo-1'],
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(examPreparationService.getBankCurationCandidates).mockResolvedValue({
    courseId: 'c1',
    courseCode: 'PRN231',
    totalPendingCount: 0,
    redCount: 0,
    yellowCount: 0,
    clearCount: 0,
    items: [],
  })
})

afterEach(cleanup)

describe('Production Hardening — TBM Slice', () => {
  it('ExamAssignmentRows does not double-count approved & handedOver and preserves overdue indicator', () => {
    const onDelete = vi.fn()
    const assignment: ExamAuthoringAssignment = {
      id: 'assign-1',
      lecturerId: 'lec-1',
      lecturerName: 'Nguyễn Minh Quân',
      structureId: 'struct-1',
      setCount: 3,
      deadline: '2020-01-15T08:00:00Z',
      notes: 'Cần đủ 3 bộ đề',
      assignedAt: '2020-01-01T08:00:00Z',
      blueprint: sampleBlueprint,
      draft: 0,
      pending: 0,
      needsRevision: 0,
      rejected: 0,
      approved: 2,
      handedOver: 2,
    }

    render(
      <ExamAssignmentRows
        assignments={[assignment]}
        structureId="struct-1"
        onDelete={onDelete}
      />,
    )

    expect(screen.getByText('2/3 bộ')).toBeTruthy()
    expect(screen.getByText(/2 đã bàn giao/)).toBeTruthy()
    expect(screen.queryByText(/4\/3/)).toBeNull()

    const progressBar = screen.getByRole('progressbar', { name: 'Tiến độ Nguyễn Minh Quân' })
    expect(progressBar).toHaveAttribute('value', '2')
    expect(progressBar).toHaveAttribute('max', '3')

    const deadlineLabel = screen.getByText('Hạn nộp')
    const deadlineValue = deadlineLabel.nextElementSibling
    expect(deadlineValue).not.toBeNull()
    expect(deadlineValue?.className).toContain('text-[#9f1239]')

    const deleteButton = screen.getByRole('button', { name: 'Gỡ phân công Nguyễn Minh Quân' })
    expect(deleteButton).toBeDisabled()
    expect(deleteButton).toHaveAttribute(
      'title',
      'Không thể gỡ vì giảng viên đã tạo 2 bộ đề gắn với phân công này',
    )
  })

  it('DepartmentCourseClosPage distinguishes loadError from EmptyState and recovers on retry', async () => {
    vi.mocked(courseCloService.list)
      .mockRejectedValueOnce({ status: 500, detail: 'Lỗi tải CLO từ máy chủ' })
      .mockResolvedValueOnce([
        {
          id: 'clo-1',
          courseId: 'course-1',
          cloCode: 'CLO1',
          description: 'Thiết kế REST API chuẩn bảo mật',
          bloomLevel: 'Apply',
          orderIndex: 1,
          isActive: true,
          createdAt: '2026-09-01T00:00:00Z',
        },
      ])

    render(
      <DepartmentCourseClosPage
        managedCourse={{ id: 'course-1', code: 'PRN231', name: 'Backend Development' }}
      />,
    )

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Lỗi tải CLO từ máy chủ')
    expect(screen.queryByText('Môn học chưa có CLO')).toBeNull()
    expect(screen.getByRole('button', { name: /Thêm CLO/ })).toBeDisabled()

    fireEvent.click(screen.getByRole('button', { name: /Thử lại/ }))

    expect(await screen.findByText('CLO1')).toBeTruthy()
    expect(screen.getByText('Thiết kế REST API chuẩn bảo mật')).toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(courseCloService.list).toHaveBeenCalledTimes(2)
  })

  it('QuestionReviewRequestsPage uses getManagedCourses and auto-clamps out-of-range page', async () => {
    vi.mocked(courseCloService.getManagedCourses).mockResolvedValue([
      { id: 'c-active', code: 'PRN231', name: 'Backend Development' },
      { id: 'c-offterm', code: 'SWP391', name: 'Software Development Project' },
    ])
    vi.mocked(questionReviewRequestService.list).mockImplementation(async (query) => {
      if (query.status !== 'PENDING') {
        const totalCount = query.status === 'IN_PROGRESS' ? 0 : query.status === 'COMPLETED' ? 14 : 15
        return { items: [], page: 1, pageSize: 10, totalCount }
      }
      if ((query.page ?? 1) > 1) {
        return { items: [], page: query.page ?? 3, pageSize: 10, totalCount: 1 }
      }
      return {
        page: 1,
        pageSize: 10,
        totalCount: 1,
        items: [
          {
            id: 'req-1',
            courseId: 'c-offterm',
            courseCode: 'SWP391',
            courseName: 'Software Development Project',
            lecturerName: 'Trần Thị B',
            lecturerEmail: 'b@fpt.edu.vn',
            status: 'PENDING',
            submittedAt: '2026-10-10T08:00:00Z',
            notes: 'Xin duyệt bộ câu hỏi luyện tập',
            version: 1,
            total: 3,
            pending: 3,
            approved: 0,
            needsRevision: 0,
            rejected: 0,
          },
        ],
      }
    })

    render(
      <MemoryRouter initialEntries={['/department-head/question-review-requests?page=3']}>
        <Routes>
          <Route
            path="/department-head/question-review-requests"
            element={<QuestionReviewRequestsPage />}
          />
        </Routes>
      </MemoryRouter>,
    )

    expect(await screen.findByText('Trần Thị B')).toBeTruthy()
    for (const [label, count] of [['Chưa xử lý', '1'], ['Đang xử lý', '0'], ['Đã xử lý', '14'], ['Tất cả', '15']]) {
      const tab = await screen.findByRole('tab', { name: new RegExp('^' + label) })
      expect(within(tab).getByText(count)).toBeVisible()
    }
    expect(courseCloService.getManagedCourses).toHaveBeenCalledTimes(1)
    expect(courseCloService.getCurrentSemesterManagedCourses).not.toHaveBeenCalled()

    await waitFor(() => {
      expect(questionReviewRequestService.list).toHaveBeenCalledWith(
        expect.objectContaining({ page: 3 }),
        expect.any(AbortSignal),
      )
      expect(questionReviewRequestService.list).toHaveBeenCalledWith(
        expect.objectContaining({ page: 1 }),
        expect.any(AbortSignal),
      )
    })

    fireEvent.click(screen.getByRole('button', { name: 'Môn học' }))
    expect(
      await screen.findByRole('option', { name: 'SWP391 – Software Development Project' }),
    ).toBeTruthy()
  })

  it('CourseConfigurationDialog clarifies MF-01/MF-02 scope, retries on error, and allows clearing numeric inputs', async () => {
    const onClose = vi.fn()
    vi.mocked(courseService.getConfiguration)
      .mockRejectedValueOnce({ status: 503, detail: 'Máy chủ tạm bận' })
      .mockResolvedValueOnce({
        courseId: 'course-1',
        courseCode: 'PRN231',
        courseName: 'Backend Development',
        transcriptBufferSeconds: 60,
        maxFollowUpQuestions: 2,
        hasFollowUp: true,
        examInputMode: 'VoiceWithTranscriptEdit',
        isActive: true,
        mockExamDurationMinutes: 20,
        mockExamTotalQuestions: 3,
        mockExamDifficultyDistribution: '{"easy":1,"medium":1,"hard":1}',
      })
    vi.mocked(courseService.updateConfiguration).mockResolvedValue({
      courseId: 'course-1',
      courseCode: 'PRN231',
      courseName: 'Backend Development',
      transcriptBufferSeconds: 90,
      maxFollowUpQuestions: 2,
      hasFollowUp: true,
      examInputMode: 'VoiceWithTranscriptEdit',
      isActive: true,
      mockExamDurationMinutes: 20,
      mockExamTotalQuestions: 4,
      mockExamDifficultyDistribution: '{"easy":2,"medium":1,"hard":1}',
    })

    render(<CourseConfigurationDialog courseId="course-1" onClose={onClose} />)

    expect(screen.getByText(/áp dụng cho luyện tập và thi thử. Khung đề thi chính thức được cấu hình riêng/i)).toBeTruthy()
    expect(screen.queryByText(/MF-01|MF-02|MF-04 v3/)).toBeNull()

    const loadAlert = await screen.findByRole('alert')
    expect(loadAlert).toHaveTextContent('Máy chủ tạm bận')
    fireEvent.click(screen.getByRole('button', { name: /Thử lại/ }))

    const bufferInput = (await screen.findByLabelText(
      /Kiểm tra nhận diện/i,
    )) as HTMLInputElement
    expect(bufferInput.value).toBe('60')

    fireEvent.change(bufferInput, { target: { value: '' } })
    expect(bufferInput.value).toBe('')

    fireEvent.submit(bufferInput.closest('form')!)
    expect(await screen.findByRole('alert')).toHaveTextContent('từ 10 đến 300 giây')
    expect(courseService.updateConfiguration).not.toHaveBeenCalled()

    fireEvent.change(bufferInput, { target: { value: '90' } })
    fireEvent.change(screen.getByLabelText('Số câu độ khó Dễ'), { target: { value: '2' } })
    fireEvent.submit(bufferInput.closest('form')!)

    await waitFor(() => {
      expect(courseService.updateConfiguration).toHaveBeenCalledWith(
        'course-1',
        expect.objectContaining({
          transcriptBufferSeconds: 90,
          mockExamDurationMinutes: 20,
          mockExamTotalQuestions: 4,
          mockExamDifficultyDistribution: '{"easy":2,"medium":1,"hard":1}',
        }),
      )
    })
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('DepartmentCoursesPage keeps courses without enabled offering visible and supports retry on load failure', async () => {
    vi.mocked(courseCloService.getManagedCourses)
      .mockRejectedValueOnce({ status: 500, detail: 'Mất kết nối dữ liệu môn học' })
      .mockResolvedValueOnce([
        { id: 'c1', code: 'PRN231', name: 'Backend Development', isActive: true },
        { id: 'c2', code: 'SWP391', name: 'Software Project', isActive: true },
        { id: 'c3', code: 'SWT301', name: 'Software Testing', isActive: true },
      ])
    vi.mocked(lecturerAssignmentService.offerings).mockResolvedValue([
      {
        courseOfferingId: 'off-1',
        courseId: 'c1',
        courseCode: 'PRN231',
        courseName: 'Backend Development',
        semesterId: 'sem-fa26',
        semesterCode: 'FA26',
        isOfferingEnabled: true,
      },
      {
        courseOfferingId: 'off-2',
        courseId: 'c2',
        courseCode: 'SWP391',
        courseName: 'Software Project',
        semesterId: 'sem-fa26',
        semesterCode: 'FA26',
        isOfferingEnabled: false,
      },
    ])
    vi.mocked(classService.listSemesters).mockResolvedValue([
      {
        id: 'sem-fa26',
        code: 'FA26',
        name: 'Fall 2026',
        startDate: '2026-01-01',
        endDate: '2099-12-31',
        isActive: true,
      },
    ])
    vi.mocked(lecturerAssignmentService.assignments).mockResolvedValue([
      {
        lecturerId: 'lec-1',
        fullName: 'Lê Văn C',
        email: 'c@fpt.edu.vn',
        isActive: true,
        semesterId: 'sem-fa26',
        semesterCode: 'FA26',
        courseOfferingId: 'off-1',
      },
    ])

    render(
      <MemoryRouter>
        <DepartmentCoursesPage />
      </MemoryRouter>,
    )

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Mất kết nối dữ liệu môn học')
    fireEvent.click(screen.getByRole('button', { name: /Thử lại/ }))

    expect(await screen.findByText('Backend Development')).toBeTruthy()
    expect(screen.getByText('Software Project')).toBeTruthy()
    expect(screen.getByText('Software Testing')).toBeTruthy()
    expect(await screen.findByText('1 giảng viên')).toBeTruthy()
    expect(screen.getAllByText('Chưa mở lớp trong kỳ')).toHaveLength(2)
    expect(screen.queryByText('Chưa tải được số giảng viên')).toBeNull()
  })

  it('ExamPreparationPage falls back to current semester on invalid URL param and opens the bank from the sidebar', async () => {
    vi.mocked(examPreparationService.list).mockResolvedValue([
      {
        id: 'prep-1',
        sessionId: 'sess-1',
        title: 'Kỳ thi cuối kỳ PRN231',
        courseId: 'c1',
        courseCode: 'PRN231',
        semesterId: 'sem-fa26',
        semesterCode: 'FA26',
        examStructureId: 'struct-1',
        status: 'IN_PROGRESS',
        requiredSetCount: 2,
        approvedSetCount: 1,
        handedOverSetCount: 0,
        deadline: '2099-12-31T12:00:00Z',
        notes: null,
        requestedAt: '2026-10-01T00:00:00Z',
        handedOverAt: null,
        assignments: [{
          id: 'assignment-1', lecturerId: 'lecturer-1', lecturerName: 'Giảng viên',
          structureId: 'struct-1', setCount: 2, deadline: '2099-12-30T12:00:00Z',
          assignedAt: '2026-10-02T00:00:00Z', notes: null,
          blueprint: { name: 'PRN231', version: 1, totalQuestions: 2, durationMinutes: 30,
            easyCount: 1, mediumCount: 1, hardCount: 0, cloIds: [] },
          draft: 1, pending: 0, needsRevision: 0, rejected: 0, approved: 1, handedOver: 0,
        }],
      },
    ])
    vi.mocked(officialExamService.getSessions).mockResolvedValue([
      {
        id: 'sess-1',
        courseId: 'c1',
        semesterId: 'sem-fa26',
        title: 'Kỳ thi cuối kỳ PRN231',
        examDate: '2099-12-31',
        examAttemptType: 'FE',
        hasFollowUp: false,
        maxFollowUpQuestions: 2,
        examInputMode: 'VoiceWithTranscriptEdit',
        transcriptBufferSeconds: 60,
        status: 'scheduled',
      },
    ])
    vi.mocked(classService.listSemesters).mockResolvedValue([
      {
        id: 'sem-fa26',
        code: 'FA26',
        name: 'Fall 2026',
        startDate: '2026-01-01',
        endDate: '2099-12-31',
        isActive: true,
      },
    ])
    vi.mocked(courseCloService.getManagedCourses).mockResolvedValue([
      { id: 'c1', code: 'PRN231', name: 'Backend Development' },
    ])

    render(
      <MemoryRouter initialEntries={['/department-head/exam-structures?semester=invalid-sem']}>
        <Sidebar collapsed={false} mobileOpen={false} onCollapse={vi.fn()} onMobileClose={vi.fn()} />
        <Routes>
          <Route path="/department-head/exam-structures" element={<ExamPreparationPage />} />
        </Routes>
      </MemoryRouter>,
    )

    fireEvent.click(await screen.findByRole('tab', { name: /^Đang chuẩn bị/ }))
    expect(await screen.findByRole('link', { name: /Kỳ thi cuối kỳ PRN231/ })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Học kỳ' })).toHaveTextContent('Fall 2026')
    expect(officialExamService.getSessions).toHaveBeenCalledWith({}, expect.any(AbortSignal))

    vi.mocked(lecturerAssignmentService.offerings).mockResolvedValue([])
    const prep = screen.getByRole('link', { name: 'Chuẩn bị đề' })
    const bank = screen.getByRole('link', { name: 'Ngân hàng đề' })
    expect(prep).toHaveAttribute('aria-current', 'page')
    fireEvent.click(bank)
    expect(bank).toHaveAttribute('aria-current', 'page')
    expect(prep).not.toHaveAttribute('aria-current')
    fireEvent.click(prep)
    expect(prep).toHaveAttribute('aria-current', 'page')
  })

  it('useExamPreparationDetail passes AbortSignal to officialExamService.getSessions and aborts on unmount', async () => {
    let capturedSignal: AbortSignal | undefined
    let resolveSessions: ((value: Awaited<ReturnType<typeof officialExamService.getSessions>>) => void) | undefined

    vi.mocked(examPreparationService.list).mockResolvedValue([
      {
        id: 'prep-1',
        sessionId: 'sess-1',
        title: 'Kỳ thi PRN231',
        courseId: 'c1',
        courseCode: 'PRN231',
        semesterId: 'sem-fa26',
        semesterCode: 'FA26',
        examStructureId: 'struct-1',
        status: 'IN_PROGRESS',
        requiredSetCount: 2,
        approvedSetCount: 0,
        handedOverSetCount: 0,
        deadline: '2099-12-31T12:00:00Z',
        notes: null,
        requestedAt: '2026-10-01T00:00:00Z',
        handedOverAt: null,
        assignments: [],
      },
    ])
    vi.mocked(officialExamService.getSessions).mockImplementation((_params, signal) => {
      capturedSignal = signal
      return new Promise((resolve) => {
        resolveSessions = resolve
      })
    })
    vi.mocked(courseCloService.getManagedCourses).mockResolvedValue([
      { id: 'c1', code: 'PRN231', name: 'Backend Development' },
    ])
    vi.mocked(lecturerAssignmentService.offerings).mockResolvedValue([])
    vi.mocked(examPreparationService.papers).mockResolvedValue([])
    vi.mocked(courseCloService.list).mockResolvedValue([])
    vi.mocked(examPreparationService.blueprint).mockResolvedValue(sampleBlueprint)

    const { unmount } = renderHook(() => useExamPreparationDetail('sess-1', true, 'head'))

    await waitFor(() => {
      expect(officialExamService.getSessions).toHaveBeenCalledWith({}, expect.any(AbortSignal))
    })
    expect(capturedSignal?.aborted).toBe(false)

    unmount()
    expect(capturedSignal?.aborted).toBe(true)

    resolveSessions?.([])
    await Promise.resolve()
    expect(examPreparationService.papers).not.toHaveBeenCalled()
    expect(courseCloService.list).not.toHaveBeenCalled()
  })

  it('Wave 2A: preparationError strips technical prefixes safely and formatSectionHeading avoids double Phần prefix', () => {
    expect(
      preparationError({
        detail: 'EXAM_SET_ALREADY_USED_IN_SEMESTER: Bộ đề đã dùng trong học kỳ này.',
      }),
    ).toBe('Bộ đề đã dùng trong học kỳ này.')
    expect(
      preparationError({
        detail: 'CONFLICT: QUESTION_TYPE_IN_USE: Loại câu hỏi đang được sử dụng.',
      }),
    ).toBe('Loại câu hỏi đang được sử dụng.')
    expect(preparationError({ detail: 'CLO1: Thiếu câu hỏi đạt chuẩn.' })).toBe(
      'CLO1: Thiếu câu hỏi đạt chuẩn.',
    )

    expect(formatSectionHeading(1, 'Phần 1: Lý thuyết')).toBe('Phần 1: Lý thuyết')
    expect(formatSectionHeading(1, 'Lý thuyết nền tảng')).toBe('Phần 1: Lý thuyết nền tảng')
    expect(formatSectionHeading(2, null)).toBe('Phần 2')
  })

  it('Wave 2A: ExamAssignmentEditDialog does not double-count approved and handedOver', async () => {
    vi.mocked(examPreparationService.updateAssignment).mockResolvedValue({ id: 'assign-1' })
    const onSaved = vi.fn()
    const onClose = vi.fn()
    const assignment: ExamAuthoringAssignment = {
      id: 'assign-1',
      lecturerId: 'lec-1',
      lecturerName: 'Nguyễn Minh Quân',
      structureId: 'struct-1',
      setCount: 3,
      deadline: '2099-12-20T08:00:00Z',
      notes: 'Ghi chú cũ',
      assignedAt: '2026-10-01T08:00:00Z',
      blueprint: sampleBlueprint,
      draft: 0,
      pending: 0,
      needsRevision: 0,
      rejected: 0,
      approved: 2,
      handedOver: 2,
    }
    const prep: ExamPreparation = {
      id: 'prep-1',
      sessionId: 'sess-1',
      title: 'Kỳ thi PRN231',
      courseId: 'c1',
      courseCode: 'PRN231',
      semesterId: 'sem-fa26',
      semesterCode: 'FA26',
      examStructureId: 'struct-1',
      status: 'IN_PROGRESS',
      requiredSetCount: 3,
      approvedSetCount: 2,
      handedOverSetCount: 2,
      deadline: '2099-12-31T12:00:00Z',
      notes: null,
      requestedAt: '2026-10-01T00:00:00Z',
      handedOverAt: null,
      assignments: [assignment],
    }

    render(
      <ExamAssignmentEditDialog
        assignment={assignment}
        preparation={prep}
        onClose={onClose}
        onSaved={onSaved}
      />,
    )

    expect(
      screen.getByText('Hiện có 2 đã duyệt · 0 chờ duyệt · 0 cần sửa · 0 nháp · 2 đã bàn giao'),
    ).toBeInTheDocument()
    // TBM can freely lower setCount below activePaperCount (e.g. 1 < 2)
    fireEvent.change(screen.getByLabelText('Số bộ đề được giao'), { target: { value: '1' } })
    fireEvent.click(screen.getByRole('button', { name: 'Lưu thay đổi' }))
    await waitFor(() =>
      expect(examPreparationService.updateAssignment).toHaveBeenCalledWith(
        'assign-1',
        expect.objectContaining({ setCount: 1 }),
      ),
    )
    expect(onSaved).toHaveBeenCalledTimes(1)
  })

  it('Wave 2A: CourseBankCurationPanel avoids duplicate tabpanel id, clears selection on band switch, hides bulk/counts on error, and searches', async () => {
    vi.mocked(examPreparationService.getBankCurationCandidates)
      .mockResolvedValueOnce({
        courseId: 'c1',
        courseCode: 'PRN231',
        totalPendingCount: 2,
        redCount: 1,
        yellowCount: 0,
        clearCount: 1,
        items: [
          {
            questionId: 'q-1',
            title: 'Dependency Injection cơ bản',
            content: 'Giải thích DI',
            difficulty: 'medium',
            bloomLevel: 'Understand',
            cloId: 'clo-1',
            cloCode: 'CLO1',
            approvalStatus: 'APPROVED',
            bankCurationStatus: 'PENDING_CURATION',
            submittedBy: 'lec-1',
            submittedByName: 'GV An',
            sourceSetCodes: ['DE-01'],
            createdAt: '2026-11-20T08:00:00Z',
            maxSimilarityScore: 0.85,
            maxSimilarityPercent: 85,
            highestBand: 'RED_80_PLUS',
            hasAudio: true,
            items: [{ id: 'i1', orderIndex: 1, promptText: 'Ví dụ về DI' }],
            matches: [{
              comparedQuestionId: 'bank-1', title: 'DI', content: 'Mô tả DI',
              difficulty: 'medium', bloomLevel: 'Understand', bankCurationStatus: 'CURATED_INTO_BANK',
              isFromExistingBank: true, sourceSetCodes: [], similarityScore: 0.85,
              similarityPercent: 85, band: 'RED_80_PLUS', hasAudio: true,
              items: [{ id: 'i2', orderIndex: 1, promptText: 'Ứng dụng DI' }],
            }],
          },
          {
            questionId: 'q-2',
            title: 'Middleware Pipeline',
            content: 'Luồng xử lý HTTP',
            difficulty: 'easy',
            bloomLevel: 'Apply',
            cloId: 'clo-2',
            cloCode: 'CLO2',
            approvalStatus: 'APPROVED',
            bankCurationStatus: 'PENDING_CURATION',
            submittedBy: 'lec-2',
            submittedByName: 'GV Bình',
            sourceSetCodes: ['DE-02'],
            createdAt: '2026-11-21T08:00:00Z',
            maxSimilarityScore: 0.2,
            maxSimilarityPercent: 20,
            highestBand: 'CLEAR',
            matches: [],
          },
        ],
      })
      .mockRejectedValueOnce({ detail: 'Lỗi hệ thống lọc kho' })

    render(
      <MemoryRouter initialEntries={['/department-head/exam-structures?view=curation']}>
        <Routes>
          <Route
            path="/department-head/exam-structures"
            element={
              <div id="dh-exam-panel-curation" role="tabpanel">
                <CourseBankCurationPanel
                  courses={[{ id: 'c1', code: 'PRN231', name: 'Backend Development' }]}
                />
              </div>
            }
          />
        </Routes>
      </MemoryRouter>,
    )

    expect(await screen.findByText('Dependency Injection cơ bản')).toBeInTheDocument()
    expect(screen.getAllByText('Có âm thanh')).toHaveLength(2)
    expect(screen.getByText('Ví dụ về DI')).toBeVisible()
    expect(screen.getByText('Ứng dụng DI')).toBeVisible()
    // Exactly 1 element with id="dh-exam-panel-curation" (no duplicate inside panel)
    expect(document.querySelectorAll('#dh-exam-panel-curation')).toHaveLength(1)

    // Search filters client-side
    fireEvent.change(screen.getByLabelText('Tìm câu hỏi chờ lọc'), {
      target: { value: 'Middleware' },
    })
    expect(screen.getByText('Middleware Pipeline')).toBeInTheDocument()
    expect(screen.queryByText('Dependency Injection cơ bản')).toBeNull()
    fireEvent.change(screen.getByLabelText('Tìm câu hỏi chờ lọc'), { target: { value: '' } })

    // Select an item, then switch band -> selection clears immediately and error hides bulk/counts
    fireEvent.click(screen.getByLabelText('Chọn câu hỏi Dependency Injection cơ bản'))
    expect(screen.getByRole('button', { name: 'Nạp kho (1)' })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('tab', { name: /Trùng cao/ }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Lỗi hệ thống lọc kho')
    expect(screen.queryByRole('button', { name: /Nạp kho \(/ })).toBeNull()
    expect(screen.getByText('Lỗi tải dữ liệu')).toBeInTheDocument()
  })

  it('Wave 2A: ExamPaperReviewDrawer promotes proactive OFFICIAL sets, localizes history actions, and avoids double Phần prefix', async () => {
    vi.mocked(examPreparationService.similarity).mockResolvedValue({
      examSetId: 'p-proactive',
      similarityPercent: 0,
      comparedPaper: null,
      questions: [],
    })
    vi.mocked(examPreparationService.history).mockResolvedValue([
      {
        id: 'rev-1',
        sequence: 1,
        action: 'UPDATED',
        actorId: 'lec-1',
        createdAt: '2026-11-20T08:00:00Z',
        notes: 'Cập nhật câu 1',
        snapshot: '{}',
      },
      {
        id: 'rev-2',
        sequence: 2,
        action: 'REVOKED',
        actorId: 'head-1',
        createdAt: '2026-11-21T08:00:00Z',
        notes: 'Rút đề thay bản mới',
        snapshot: '{}',
      },
    ])
    const proactivePaper: ExamPaper = {
      id: 'p-proactive',
      assignmentId: null,
      structureId: 'struct-1',
      courseId: 'c1',
      sessionId: null,
      createdBy: 'lec-1',
      setCode: 'PRN231-PRO-01',
      status: 'OFFICIAL',
      reviewNotes: null,
      submittedAt: '2026-11-20T08:00:00Z',
      approvedAt: '2026-11-20T09:00:00Z',
      handedOverAt: null,
      generatedAt: '2026-11-20T07:00:00Z',
      isSampleSet: false,
      isActive: true,
      questions: [
        {
          questionId: 'q-1',
          sourceQuestionId: null,
          sectionOrderIndex: 1,
          sectionTitle: 'Phần 1: Lý thuyết cốt lõi',
          orderIndex: 1,
          title: 'Kiến trúc 4 tầng',
          content: 'Trình bày Clean Architecture',
          bloomLevel: 'Understand',
          difficulty: 'easy',
          cloId: null,
          sampleAnswer: 'Domain ở trung tâm không phụ thuộc Infrastructure.',
          imageUrl: null,
          imageDescription: null,
          rubricName: 'Rubric 1',
          totalMaxScore: 10,
          criteria: [],
        },
      ],
    }

    render(
      <ExamPaperReviewDrawer
        paper={proactivePaper}
        author="GV Nguyễn A"
        clos={[]}
        readOnly={false}
        onClose={vi.fn()}
        onReviewed={vi.fn()}
      />,
    )

    expect(screen.getByText('Phần 1: Lý thuyết cốt lõi')).toBeInTheDocument()
    expect(screen.queryByText(/Phần 1:\s*Phần 1:/)).toBeNull()
    expect(screen.getByRole('button', { name: 'Thêm câu vào ngân hàng' })).toBeEnabled()

    fireEvent.click(await screen.findByRole('button', { name: 'Lịch sử xử lý' }))
    expect(await screen.findByText(/Cập nhật bộ đề/)).toBeInTheDocument()
    expect(screen.getByText(/Thu hồi bàn giao/)).toBeInTheDocument()
  })

  it('Wave 2A: DepartmentCourseDetailPage surfaces offerings load error with retry and shows clear configuration CTA', async () => {
    vi.mocked(courseCloService.getManagedCourses).mockResolvedValue([
      { id: 'course-1', code: 'PRN231', name: 'Backend Development' },
    ])
    vi.mocked(courseCloService.list).mockResolvedValue([])
    vi.mocked(classService.listSemesters).mockResolvedValue([])
    vi.mocked(lecturerAssignmentService.offerings)
      .mockRejectedValueOnce({ detail: 'Lỗi tải học kỳ mở môn' })
      .mockResolvedValue([])
    vi.mocked(lecturerAssignmentService.assignments).mockResolvedValue([])

    render(
      <MemoryRouter initialEntries={['/department-head/courses/course-1?tab=clos']}>
        <Routes>
          <Route path="/department-head/courses/:courseId" element={<DepartmentCourseDetailPage />} />
        </Routes>
      </MemoryRouter>,
    )

    expect(await screen.findByRole('button', { name: /Cấu hình Luyện tập & Thi thử/i })).toBeTruthy()
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Lỗi tải học kỳ mở môn')
    fireEvent.click(screen.getByRole('button', { name: 'Thử lại' }))
    await waitFor(() => expect(screen.queryByText('Lỗi tải học kỳ mở môn')).toBeNull())
  })
})
