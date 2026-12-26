import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation, useSearchParams } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from '@/components/common/toastStore'
import { ExaminationOfficerAppealRedirectPage } from '../ExaminationOfficerAppealRedirectPage'
import { ExaminationOfficerCourseAppealsPage } from '../ExaminationOfficerCourseAppealsPage'
import { appealsService } from '@/services/appeals.service'
import { classService } from '@/services/class.service'
import { officialExamService } from '@/services/officialExam.service'
import type {
  Appeal,
  AppealAllocationProposal,
  AppealAssignmentProposalItem,
  LecturerAllocationSummary,
} from '@/types/appeal.types'
import type { OfficialExamSession } from '@/types/officialExam.types'

vi.mock('@/services/appeals.service', () => ({
  appealsService: {
    list: vi.fn(),
    getById: vi.fn(),
    getEvidence: vi.fn(),
    getAllocationProposal: vi.fn(),
    assignLecturer: vi.fn(),
    batchAssign: vi.fn(),
    review: vi.fn(),
  },
}))

vi.mock('@/services/class.service', () => ({
  classService: { listSemesters: vi.fn() },
}))

vi.mock('@/services/officialExam.service', () => ({
  officialExamService: { getSessions: vi.fn() },
}))

vi.mock('@/components/common/toastStore', () => ({
  toast: {
    success: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
    error: vi.fn(),
  },
}))

const sessionFa: OfficialExamSession = {
  id: 'session-fa',
  courseId: 'course-1',
  courseCode: 'SWD392',
  courseName: 'Software Architecture',
  semesterId: 'semester-fa',
  title: 'Final examination',
  examDate: '2026-11-01T08:00:00Z',
  hasFollowUp: false,
  maxFollowUpQuestions: 0,
  examInputMode: 'VOICE',
  transcriptBufferSeconds: 0,
  status: 'COMPLETED',
}

const sessionSp: OfficialExamSession = {
  ...sessionFa,
  id: 'session-sp',
  semesterId: 'semester-sp',
}

const lecturerSummaries: LecturerAllocationSummary[] = [
  { lecturerId: 'lecturer-1', lecturerName: 'Teacher One', email: 'one@example.edu', assignedCount: 0, existingActiveCount: 0 },
  { lecturerId: 'lecturer-2', lecturerName: 'Teacher Two', email: 'two@example.edu', assignedCount: 23, existingActiveCount: 23 },
]

function makeAppeal(
  id: string,
  studentId: string,
  status: string,
  options: Partial<Appeal> = {},
): Appeal {
  return {
    id,
    ticketId: `ticket-${id}`,
    studentId,
    studentCode: `SE-${studentId}`,
    studentName: `Student ${studentId}`,
    sessionId: 'session-fa',
    sessionTitle: 'Legacy title',
    submissionId: null,
    reason: 'Private appeal reason',
    status,
    assignedTo: null,
    assignedToName: '',
    reviewedBy: null,
    reviewedByName: null,
    decision: null,
    originalScore: 6,
    proposedScore: null,
    reviewNotes: null,
    decisionNotes: null,
    createdAt: '2026-11-01T08:00:00Z',
    updatedAt: '2026-11-01T08:00:00Z',
    resolvedAt: null,
    ...options,
  }
}

function makeProposalItem(appealId: string, sessionId = 'session-fa', eligibleLecturerIds = ['lecturer-1', 'lecturer-2']): AppealAssignmentProposalItem {
  return {
    appealId,
    ticketId: `ticket-${appealId}`,
    studentCode: '',
    studentName: '',
    sessionId,
    sessionTitle: 'Final examination',
    initialExaminerUserId: 'examiner-1',
    initialExaminerName: 'Initial examiner',
    proposedLecturerId: null,
    proposedLecturerName: null,
    originalScore: 6,
    reason: '',
    eligibleLecturerIds,
  }
}

function makeProposal(
  items: AppealAssignmentProposalItem[],
  summaries = lecturerSummaries,
): AppealAllocationProposal {
  return {
    totalAppeals: items.length,
    totalLecturers: summaries.length,
    exceedsStandardQuota: false,
    lecturerSummaries: summaries,
    items,
  }
}

function LocationProbe() {
  const location = useLocation()
  return <output data-testid="location">{location.pathname}{location.search}</output>
}

function HighlightSwitcher() {
  const [, setSearchParams] = useSearchParams()
  return <button type="button" onClick={() => setSearchParams({ semesterId: 'semester-fa', highlight: 'appeal-second' })}>Mở đơn thứ hai</button>
}

function SemesterSwitcher() {
  const [, setSearchParams] = useSearchParams()
  return <button type="button" onClick={() => setSearchParams({ semesterId: 'semester-sp' })}>Chuyển học kỳ</button>
}

function renderCoursePage(initialEntry = '/examination-officer/appeals/courses/course-1?semesterId=semester-fa') {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <LocationProbe />
      <Routes>
        <Route path="/examination-officer/appeals/courses/:courseId" element={<ExaminationOfficerCourseAppealsPage />} />
        <Route path="/examination-officer/appeals/:appealId" element={<ExaminationOfficerAppealRedirectPage />} />
      </Routes>
    </MemoryRouter>,
  )
}

async function openLecturerOptions(row: HTMLElement, label: string) {
  fireEvent.click(within(row).getByRole('button', { name: label }))
  return screen.findByRole('listbox', { name: label })
}

async function selectLecturer(row: HTMLElement, label: string, optionName: RegExp | string) {
  const listbox = await openLecturerOptions(row, label)
  fireEvent.click(within(listbox).getByRole('option', { name: optionName }))
}

function setupCourseData(appeals: Appeal[], sessions: OfficialExamSession[] = [sessionFa]) {
  vi.mocked(appealsService.list).mockResolvedValue(appeals)
  vi.mocked(officialExamService.getSessions).mockResolvedValue(sessions)
  vi.mocked(classService.listSemesters).mockResolvedValue([
    { id: 'semester-fa', code: 'FA26', name: 'Fall 2026', startDate: '', endDate: '', isActive: true },
    { id: 'semester-sp', code: 'SP26', name: 'Spring 2026', startDate: '', endDate: '', isActive: false },
  ])
  vi.mocked(appealsService.getAllocationProposal).mockImplementation(async (params) => {
    if (typeof params === 'string') {
      return makeProposal(appeals.filter((appeal) => appeal.sessionId === params).map((appeal) => makeProposalItem(appeal.id, params)))
    }
    const matchingSessionIds = new Set(
      sessions
        .filter((session) =>
          (!params?.sessionId || session.id === params.sessionId)
          && (!params?.courseId || session.courseId === params.courseId)
          && (!params?.semesterId || session.semesterId === params.semesterId),
        )
        .map((session) => session.id),
    )
    const scoped = appeals.filter((appeal) =>
      matchingSessionIds.has(appeal.sessionId)
      || (Boolean(params?.courseId) && appeal.courseId === params?.courseId && (!params?.semesterId || appeal.semesterId === params.semesterId)),
    )
    return makeProposal(scoped.map((appeal) => makeProposalItem(appeal.id, appeal.sessionId)))
  })
}

describe('ExaminationOfficerCourseAppealsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(appealsService.assignLecturer).mockResolvedValue({} as Appeal)
    vi.mocked(appealsService.batchAssign).mockResolvedValue({
      totalAssigned: 0,
      assignedCount: 0,
      failedCount: 0,
      assignedAppeals: [],
    })
    vi.mocked(appealsService.review).mockResolvedValue({} as Appeal)
  })

  it('shows the student-to-lecturer flow and opens the appeal details without loading evidence', async () => {
    const appeal = makeAppeal('appeal-pending', 'student-1', 'SUBMITTED_TO_EXAM_OFFICE')
    setupCourseData([appeal])

    renderCoursePage()

    expect(await screen.findByRole('heading', { name: /SWD392 · Software Architecture/ })).toBeInTheDocument()
    expect(screen.getByText('Student student-1')).toBeInTheDocument()
    expect(screen.getByText('SE-student-1')).toBeInTheDocument()
    expect(screen.getByRole('table', { name: 'Danh sách đơn phúc khảo' })).toBeInTheDocument()
    expect(screen.queryByText('Private appeal reason')).not.toBeInTheDocument()
    expect(document.querySelector('textarea')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Xem chi tiết đơn phúc khảo của Student student-1' }))
    expect(screen.getByRole('dialog', { name: 'Đơn phúc khảo' })).toBeInTheDocument()
    expect(screen.getByText('Private appeal reason')).toBeInTheDocument()
    const detailsDialog = screen.getByRole('dialog', { name: 'Đơn phúc khảo' })
    expect(within(detailsDialog).getByText('Điểm gốc')).toBeInTheDocument()
    expect(within(detailsDialog).getByText('6.00')).toBeInTheDocument()
    expect(within(detailsDialog).getByText('Ngày gửi đơn')).toBeInTheDocument()
    expect(appealsService.getEvidence).not.toHaveBeenCalled()
  })

  it('assigns one appeal immediately and reloads the latest course data', async () => {
    const appeal = makeAppeal('appeal-one', 'student-1', 'SUBMITTED_TO_EXAM_OFFICE')
    setupCourseData([appeal])

    renderCoursePage()

    const row = await screen.findByRole('row', { name: /Student student-1/ })
    await selectLecturer(row, 'Chọn giảng viên chấm lại cho Student student-1', /Teacher One/)
    fireEvent.click(within(row).getByRole('button', { name: 'Phân công' }))

    await waitFor(() => expect(appealsService.assignLecturer).toHaveBeenCalledWith('appeal-one', { lecturerId: 'lecturer-1' }))
    await waitFor(() => expect(appealsService.list).toHaveBeenCalledTimes(2))
    expect(toast.success).toHaveBeenCalledWith('Đã phân công chấm lại cho Student student-1.')
  })

  it('removes an empty lecturer draft so the batch save bar disappears', async () => {
    const appeal = makeAppeal('appeal-clear', 'student-clear', 'SUBMITTED_TO_EXAM_OFFICE')
    setupCourseData([appeal])
    renderCoursePage()

    const row = await screen.findByRole('row', { name: /Student student-clear/ })
    await selectLecturer(row, 'Chọn giảng viên chấm lại cho Student student-clear', /Teacher One/)
    expect(await screen.findByRole('button', { name: 'Lưu phân công (1)' })).toBeInTheDocument()

    await selectLecturer(row, 'Chọn giảng viên chấm lại cho Student student-clear', 'Chọn giảng viên chấm lại...')
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Lưu phân công (1)' })).not.toBeInTheDocument())
    expect(screen.queryByText('Đã chọn giảng viên cho 1 đơn')).not.toBeInTheDocument()
    expect(appealsService.batchAssign).not.toHaveBeenCalled()
  })

  it('keeps the selected lecturer enabled when a suggested assignment reaches 24 of 24', async () => {
    const appeals = [
      makeAppeal('appeal-1', 'student-1', 'SUBMITTED_TO_EXAM_OFFICE'),
      makeAppeal('appeal-2', 'student-2', 'SUBMITTED_TO_EXAM_OFFICE'),
    ]
    setupCourseData(appeals)
    renderCoursePage()

    fireEvent.click(await screen.findByRole('button', { name: 'Gợi ý phân đều' }))
    const rowTwo = await screen.findByRole('row', { name: /Student student-2/ })
    const lecturerLabel = 'Chọn giảng viên chấm lại cho Student student-2'
    const selectedOptions = await openLecturerOptions(rowTwo, lecturerLabel)
    const selectedOption = within(selectedOptions).getByRole('option', { name: /Teacher Two/ })
    expect(selectedOption).toBeEnabled()
    expect(selectedOption).toHaveAttribute('aria-selected', 'true')
  })

  it('uses remainingQuota when existingActiveCount is absent', async () => {
    const appeal = makeAppeal('appeal-remaining', 'student-remaining', 'SUBMITTED_TO_EXAM_OFFICE')
    setupCourseData([appeal])
    vi.mocked(appealsService.getAllocationProposal).mockResolvedValue(makeProposal(
      [makeProposalItem(appeal.id, 'session-fa', ['lecturer-2'])],
      [{ ...lecturerSummaries[1], existingActiveCount: undefined, remainingQuota: 1 }],
    ))

    renderCoursePage()

    const row = await screen.findByRole('row', { name: /Student student-remaining/ })
    const listbox = await openLecturerOptions(row, 'Chọn giảng viên chấm lại cho Student student-remaining')
    expect(within(listbox).getByRole('option', { name: /Teacher Two/ })).toBeEnabled()
    fireEvent.click(within(listbox).getByRole('option', { name: /Teacher Two/ }))
    expect(within(row).getByRole('button', { name: 'Phân công' })).toBeEnabled()
  })

  it('matches Vietnamese đ/Đ when searching student names without diacritics', async () => {
    const appeals = [
      makeAppeal('appeal-do', 'student-do', 'SUBMITTED_TO_EXAM_OFFICE', { studentName: 'Đỗ Hải Nam' }),
      makeAppeal('appeal-duc', 'student-duc', 'SUBMITTED_TO_EXAM_OFFICE', { studentName: 'Phạm Minh Đức' }),
    ]
    setupCourseData(appeals)
    renderCoursePage()

    await screen.findByRole('table', { name: 'Danh sách đơn phúc khảo' })
    const searchInput = screen.getByLabelText('Tìm tên sinh viên hoặc mã sinh viên')
    fireEvent.change(searchInput, { target: { value: 'Do' } })
    expect(screen.getByText('Đỗ Hải Nam')).toBeInTheDocument()
    expect(screen.queryByText('Phạm Minh Đức')).not.toBeInTheDocument()
    fireEvent.change(searchInput, { target: { value: 'Duc' } })
    expect(screen.getByText('Phạm Minh Đức')).toBeInTheDocument()
    expect(screen.queryByText('Đỗ Hải Nam')).not.toBeInTheDocument()
  })

  it('suggests a balanced batch under course and backend quotas, then saves it', async () => {
    const appeals = [
      makeAppeal('appeal-1', 'student-1', 'SUBMITTED_TO_EXAM_OFFICE'),
      makeAppeal('appeal-2', 'student-2', 'SUBMITTED_TO_EXAM_OFFICE'),
    ]
    setupCourseData(appeals)

    renderCoursePage()

    fireEvent.click(await screen.findByRole('button', { name: 'Gợi ý phân đều' }))
    await waitFor(() => expect(screen.getByText('Đã chọn giảng viên cho 2 đơn')).toBeInTheDocument())
    const rowOne = screen.getByRole('row', { name: /Student student-1/ })
    const rowTwo = screen.getByRole('row', { name: /Student student-2/ })
    expect(within(rowOne).getByRole('button', { name: 'Chọn giảng viên chấm lại cho Student student-1' })).toHaveTextContent('Teacher One')
    expect(within(rowTwo).getByRole('button', { name: 'Chọn giảng viên chấm lại cho Student student-2' })).toHaveTextContent('Teacher Two')

    fireEvent.click(screen.getByRole('button', { name: 'Lưu phân công (2)' }))
    await waitFor(() => expect(appealsService.batchAssign).toHaveBeenCalledTimes(1))
    const request = vi.mocked(appealsService.batchAssign).mock.calls[0][0]
    expect(request.assignments).toEqual([
      { appealId: 'appeal-1', lecturerId: 'lecturer-1' },
      { appealId: 'appeal-2', lecturerId: 'lecturer-2' },
    ])
  })

  it('blocks lecturers at 12 distinct course students or 24 global active appeals, but allows the same student', async () => {
    const existing = Array.from({ length: 12 }, (_, index) =>
      makeAppeal(`assigned-${index + 1}`, `student-${index + 1}`, 'ASSIGNED_TO_LECTURER', {
        assignedTo: 'lecturer-1',
        assignedToName: 'Teacher One',
      }),
    )
    const pendingNew = makeAppeal('pending-new', 'student-13', 'SUBMITTED_TO_EXAM_OFFICE')
    const pendingSame = makeAppeal('pending-same', 'student-1', 'SUBMITTED_TO_EXAM_OFFICE')
    setupCourseData([...existing, pendingNew, pendingSame])
    vi.mocked(appealsService.getAllocationProposal).mockResolvedValue(makeProposal(
      [makeProposalItem(pendingNew.id), makeProposalItem(pendingSame.id)],
      [
        lecturerSummaries[0],
        { ...lecturerSummaries[1], existingActiveCount: 24 },
      ],
    ))

    renderCoursePage()

    const newRow = await screen.findByRole('row', { name: /Student student-13/ })
    const newListbox = await openLecturerOptions(newRow, 'Chọn giảng viên chấm lại cho Student student-13')
    expect(within(newListbox).getByRole('option', { name: /Teacher One/ })).toBeDisabled()
    expect(within(newListbox).getByRole('option', { name: /Teacher Two/ })).toBeDisabled()
    fireEvent.keyDown(window, { key: 'Escape' })

    const repeatedStudentRow = document.querySelector('[data-appeal-id="pending-same"]')
    expect(repeatedStudentRow).not.toBeNull()
    expect(within(repeatedStudentRow as HTMLElement).getByText('Đơn #2/2')).toBeInTheDocument()
    const repeatedListbox = await openLecturerOptions(repeatedStudentRow as HTMLElement, 'Chọn giảng viên chấm lại cho Student student-1')
    expect(within(repeatedListbox).getByRole('option', { name: /Teacher One/ })).toBeEnabled()
    expect(within(repeatedListbox).getByRole('option', { name: /Teacher Two/ })).toBeDisabled()
  })

  it('updates a lecturer regrade in one click using the fixed system note', async () => {
    const appeal = makeAppeal('appeal-regraded', 'student-3', 'REGRADED_BY_LECTURER', {
      assignedTo: 'lecturer-1',
      assignedToName: 'Teacher One',
      proposedScore: 8.5,
    })
    setupCourseData([appeal])

    renderCoursePage()

    fireEvent.click(await screen.findByRole('button', { name: 'Cập nhật điểm (8.50)' }))

    await waitFor(() => expect(appealsService.review).toHaveBeenCalledWith('appeal-regraded', {
      decision: 'APPROVED',
      proposedScore: 8.5,
      reviewNotes: 'Đồng ý cập nhật điểm theo kết quả giảng viên chấm lại.',
    }))
    expect(toast.success).toHaveBeenCalledWith('Đã cập nhật điểm 8.50 cho Student student-3.')
  })

  it('reloads after a backend conflict and reports only one actionable error', async () => {
    const appeal = makeAppeal('appeal-conflict', 'student-4', 'SUBMITTED_TO_EXAM_OFFICE')
    setupCourseData([appeal])
    vi.mocked(appealsService.assignLecturer).mockRejectedValueOnce({
      response: { status: 409, data: { message: 'Assignment conflict' } },
    })

    renderCoursePage()

    const row = await screen.findByRole('row', { name: /Student student-4/ })
    await selectLecturer(row, 'Chọn giảng viên chấm lại cho Student student-4', /Teacher One/)
    fireEvent.click(within(row).getByRole('button', { name: 'Phân công' }))

    await waitFor(() => expect(appealsService.list).toHaveBeenCalledTimes(2))
    expect(toast.error).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('requires a semester selection when a course has appeals in multiple semesters', async () => {
    const appealFa = makeAppeal('appeal-fa', 'student-fa', 'SUBMITTED_TO_EXAM_OFFICE')
    const appealSp = makeAppeal('appeal-sp', 'student-sp', 'SUBMITTED_TO_EXAM_OFFICE', { sessionId: 'session-sp' })
    setupCourseData([appealFa, appealSp], [sessionFa, sessionSp])

    renderCoursePage('/examination-officer/appeals/courses/course-1')

    expect(await screen.findByRole('heading', { name: 'Chọn học kỳ' })).toBeInTheDocument()
    expect(appealsService.getAllocationProposal).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Chọn học kỳ' }))
    fireEvent.click(await screen.findByRole('option', { name: /SP26/ }))
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('semesterId=semester-sp'))
    expect(await screen.findByText('Student student-sp')).toBeInTheDocument()
    expect(screen.queryByText('Student student-fa')).not.toBeInTheDocument()
  })

  it('keeps the course title and shows an empty state for a valid semester with no appeals', async () => {
    setupCourseData(
      [makeAppeal('appeal-fa-only', 'student-fa', 'SUBMITTED_TO_EXAM_OFFICE')],
      [sessionFa, sessionSp],
    )
    renderCoursePage('/examination-officer/appeals/courses/course-1?semesterId=semester-sp')

    expect(await screen.findByRole('heading', { name: 'SWD392 · Software Architecture' })).toBeInTheDocument()
    expect(await screen.findByText('Chưa có đơn trong học kỳ này')).toBeInTheDocument()
  })

  it('resets search and status filters when the course semester scope changes', async () => {
    setupCourseData([
      makeAppeal('appeal-fa', 'student-fa', 'SUBMITTED_TO_EXAM_OFFICE'),
      makeAppeal('appeal-sp', 'student-sp', 'SUBMITTED_TO_EXAM_OFFICE', { sessionId: 'session-sp' }),
    ], [sessionFa, sessionSp])
    render(
      <MemoryRouter initialEntries={['/examination-officer/appeals/courses/course-1?semesterId=semester-fa']}>
        <LocationProbe />
        <SemesterSwitcher />
        <Routes>
          <Route path="/examination-officer/appeals/courses/:courseId" element={<ExaminationOfficerCourseAppealsPage />} />
        </Routes>
      </MemoryRouter>,
    )

    await screen.findByText('Student student-fa')
    fireEvent.change(screen.getByLabelText('Tìm tên sinh viên hoặc mã sinh viên'), { target: { value: 'no-match' } })
    fireEvent.click(screen.getByRole('tab', { name: /Đang chấm lại\s*0/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Chuyển học kỳ' }))

    expect(await screen.findByText('Student student-sp')).toBeInTheDocument()
    expect(screen.getByLabelText('Tìm tên sinh viên hoặc mã sinh viên')).toHaveValue('')
    expect(screen.getByRole('tab', { name: /Tất cả\s*1/ })).toHaveAttribute('aria-selected', 'true')
  })

  it('scrolls and highlights each new appeal deep link within the same course and semester', async () => {
    const scrollSpy = vi.fn()
    const originalDescriptor = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollIntoView')
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: scrollSpy })
    setupCourseData([
      makeAppeal('appeal-first', 'student-first', 'SUBMITTED_TO_EXAM_OFFICE'),
      makeAppeal('appeal-second', 'student-second', 'SUBMITTED_TO_EXAM_OFFICE'),
    ])

    try {
      render(
        <MemoryRouter initialEntries={['/examination-officer/appeals/courses/course-1?semesterId=semester-fa&highlight=appeal-first']}>
          <LocationProbe />
          <HighlightSwitcher />
          <Routes>
            <Route path="/examination-officer/appeals/courses/:courseId" element={<ExaminationOfficerCourseAppealsPage />} />
          </Routes>
        </MemoryRouter>,
      )

      await waitFor(() => expect(scrollSpy).toHaveBeenCalledTimes(1))
      fireEvent.click(screen.getByRole('button', { name: 'Mở đơn thứ hai' }))
      await waitFor(() => expect(scrollSpy).toHaveBeenCalledTimes(2))
      expect(screen.getByTestId('location')).toHaveTextContent('highlight=appeal-second')
    } finally {
      if (originalDescriptor) Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', originalDescriptor)
      else Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView')
    }
  })

  it('resolves dashboard deep links to the matching course, semester, and appeal row', async () => {
    vi.mocked(appealsService.getById).mockResolvedValue(makeAppeal('appeal-link', 'student-link', 'SUBMITTED_TO_EXAM_OFFICE'))
    vi.mocked(officialExamService.getSessions).mockResolvedValue([sessionFa])

    render(
      <MemoryRouter initialEntries={['/examination-officer/appeals/appeal-link']}>
        <LocationProbe />
        <Routes>
          <Route path="/examination-officer/appeals/:appealId" element={<ExaminationOfficerAppealRedirectPage />} />
          <Route path="/examination-officer/appeals/courses/:courseId" element={<p>Course destination</p>} />
        </Routes>
      </MemoryRouter>,
    )

    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent(
      '/examination-officer/appeals/courses/course-1?semesterId=semester-fa&highlight=appeal-link',
    ))
  })

  it('supports reassigning an ASSIGNED_TO_LECTURER appeal while disabling current and initial graders and hiding legacy chip when no legacy appeals exist', async () => {
    const assigned = makeAppeal('appeal-assigned', 'student-assigned', 'ASSIGNED_TO_LECTURER', {
      assignedTo: 'lecturer-1',
      assignedToName: 'Teacher One',
      initialExaminerUserId: 'lecturer-initial',
      courseId: 'course-1',
      courseCode: 'SWD392',
      courseName: 'Software Architecture',
      semesterId: 'semester-fa',
      semesterCode: 'FA26',
    })
    setupCourseData([assigned])
    vi.mocked(appealsService.getAllocationProposal).mockResolvedValue(makeProposal([], [
      { ...lecturerSummaries[0], existingActiveCount: 1, remainingQuota: 23 },
      { ...lecturerSummaries[1], existingActiveCount: 2, remainingQuota: 22 },
      { lecturerId: 'lecturer-initial', lecturerName: 'Initial Examiner', email: 'init@example.edu', assignedCount: 0, existingActiveCount: 0, remainingQuota: 24 },
    ]))

    renderCoursePage()

    const row = await screen.findByRole('row', { name: /Student student-assigned/ })
    expect(screen.queryByRole('button', { name: /Chờ cập nhật/ })).not.toBeInTheDocument()

    fireEvent.click(within(row).getByRole('button', { name: 'Đổi giảng viên' }))
    const listbox = await openLecturerOptions(row, 'Đổi giảng viên chấm lại cho Student student-assigned')
    expect(within(listbox).getByRole('option', { name: /Teacher One.*Đang phụ trách đơn này/ })).toBeDisabled()
    expect(within(listbox).getByRole('option', { name: /Initial Examiner.*Là giám khảo của bài thi gốc/ })).toBeDisabled()
    expect(within(listbox).getByRole('option', { name: /Teacher Two/ })).toBeEnabled()

    fireEvent.click(within(listbox).getByRole('option', { name: /Teacher Two/ }))
    fireEvent.click(within(row).getByRole('button', { name: 'Lưu đổi GV' }))

    await waitFor(() =>
      expect(appealsService.assignLecturer).toHaveBeenCalledWith('appeal-assigned', { lecturerId: 'lecturer-2' }),
    )
    expect(toast.success).toHaveBeenCalledWith('Đã đổi giảng viên chấm lại cho Student student-assigned.')
  })

  it('R2.3: distinguishes APPROVED (Đã chốt điểm) and REJECTED (Đã từ chối) badges with distinct styles', async () => {
    const approvedAppeal = makeAppeal('appeal-approved-badge', 'student-approved', 'APPROVED', {
      assignedTo: 'lecturer-1',
      assignedToName: 'Teacher One',
      proposedScore: 8.5,
    })
    const rejectedAppeal = makeAppeal('appeal-rejected-badge', 'student-rejected', 'REJECTED', {
      assignedTo: 'lecturer-2',
      assignedToName: 'Teacher Two',
      proposedScore: 6.0,
    })
    setupCourseData([approvedAppeal, rejectedAppeal])

    renderCoursePage()

    const approvedRow = await screen.findByRole('row', { name: /Student student-approved/ })
    const rejectedRow = await screen.findByRole('row', { name: /Student student-rejected/ })

    const approvedBadge = within(approvedRow).getByText('Đã chốt điểm')
    const rejectedBadge = within(rejectedRow).getByText('Đã từ chối')

    expect(approvedBadge).toBeInTheDocument()
    expect(rejectedBadge).toBeInTheDocument()
    expect(within(rejectedRow).queryByText('Đã hoàn tất')).not.toBeInTheDocument()
    expect(approvedBadge.className).not.toBe(rejectedBadge.className)
    expect(approvedBadge.className).toContain('bg-[#D5F5E7]')
    expect(rejectedBadge.className).toContain('bg-[#FCDDE3]')
  })
})
