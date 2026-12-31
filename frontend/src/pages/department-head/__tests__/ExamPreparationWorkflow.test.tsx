import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { ExamPreparationPage } from '../ExamPreparationPage'
import { ExamPreparationDetailPage } from '../ExamPreparationDetailPage'
import {
  ExamBlueprintDialog,
  ExamAssignmentDialog,
  ExamAssignmentEditDialog,
} from '@/components/official-exams/ExamPreparationDialogs'
import type {
  ExamAuthoringAssignment,
  ExamBlueprint,
  ExamPaper,
  ExamPreparation,
} from '@/types/examPreparation.types'
import { examPreparationService as service } from '@/services/examPreparation.service'
import { officialExamService } from '@/services/officialExam.service'
import { classService } from '@/services/class.service'
import { courseCloService } from '@/services/courseClo.service'
import { courseQuestionTypeService } from '@/services/courseQuestionType.service'
import { lecturerAssignmentService } from '@/services/lecturerAssignment.service'
import { officialBlueprintService } from '@/services/officialBlueprint.service'
import type { CourseQuestionTypeDto, OfficialBlueprintDto } from '@/types/mf04V3.types'
const auth = vi.hoisted(() => ({ role: 'DepartmentHead' }))
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'head', role: auth.role } }) }))
vi.mock('@/services/examPreparation.service', () => ({
  examPreparationService: {
    list: vi.fn(),
    papers: vi.fn(),
    blueprint: vi.fn(),
    duplicates: vi.fn(),
    similarity: vi.fn(),
    capacity: vi.fn(),
    updateReuse: vi.fn(),
    promoteQuestions: vi.fn(),
    bankCandidates: vi.fn(),
    history: vi.fn(),
    decide: vi.fn(),
    configure: vi.fn(),
    assign: vi.fn(),
    assignBatch: vi.fn(),
    updateAssignment: vi.fn(),
    deleteAssignment: vi.fn(),
    handOver: vi.fn(),
    getBankCurationCandidates: vi.fn(),
    decideBankCuration: vi.fn(),
  },
}))
vi.mock('@/services/question.service', () => ({
  questionService: {
    getQuestions: vi.fn(),
  },
}))
vi.mock('@/services/officialExam.service', () => ({
  officialExamService: {
    getSessions: vi.fn(),
    configureFollowUp: vi.fn(),
    getExamStructures: vi.fn(),
    createExamStructure: vi.fn(),
    updateExamStructure: vi.fn(),
  },
}))
vi.mock('@/services/course.service', () => ({
  courseService: {
    getLecturerCourses: vi.fn(),
  },
}))
vi.mock('@/services/class.service', () => ({ classService: { listSemesters: vi.fn() } }))
vi.mock('@/services/courseClo.service', () => ({
  courseCloService: { getManagedCourses: vi.fn(), list: vi.fn() },
}))
vi.mock('@/services/courseQuestionType.service', () => ({
  courseQuestionTypeService: {
    list: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    remove: vi.fn(),
  },
}))
vi.mock('@/services/officialBlueprint.service', () => ({
  officialBlueprintService: {
    getActive: vi.fn(),
    save: vi.fn(),
    listVersions: vi.fn(),
    getVersion: vi.fn(),
  },
}))
vi.mock('@/services/lecturerAssignment.service', () => ({
  lecturerAssignmentService: {
    offerings: vi.fn(),
    assignments: vi.fn(),
    search: vi.fn(),
    sync: vi.fn(),
  },
}))
const base = '/department-head/exam-structures'
const blueprint: ExamBlueprint = {
  id: 'structure',
  name: 'Cấu trúc FE',
  totalQuestions: 3,
  durationMinutes: 30,
  easyCount: 1,
  mediumCount: 1,
  hardCount: 1,
  cloIds: ['clo'],
}
const questionTypes: CourseQuestionTypeDto[] = [
  {
    id: 'qt-theory',
    courseId: 'course',
    code: 'THEORY',
    name: 'Lý thuyết nền tảng',
    description: null,
    displayOrder: 1,
    isActive: true,
    usageCount: 3,
    createdBy: 'head',
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  },
  {
    id: 'qt-case',
    courseId: 'course',
    code: 'CASE',
    name: 'Tình huống thực tế',
    description: null,
    displayOrder: 2,
    isActive: true,
    usageCount: 1,
    createdBy: 'head',
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  },
]
const officialBlueprintV3: OfficialBlueprintDto = {
  id: 'structure',
  courseId: 'course',
  courseCode: 'PRN231',
  name: 'Khung đề thi thật PRN231',
  structureKind: 'OFFICIAL',
  version: 2,
  parentStructureId: null,
  totalQuestions: 3,
  easyCount: 1,
  mediumCount: 1,
  hardCount: 1,
  durationMinutes: 30,
  requiredSetCount: 2,
  isActive: true,
  isReferenced: true,
  createdBy: 'head',
  createdAt: '2026-11-15T08:00:00Z',
  sections: [
    {
      id: 'sec-1',
      orderIndex: 1,
      title: 'Lý thuyết nền tảng',
      description: 'Trình bày khái niệm cốt lõi',
      durationMinutes: 12,
      slots: [
        {
          id: 'slot-1',
          sectionId: 'sec-1',
          slotOrderInSection: 1,
          globalOrderIndex: 1,
          questionTypeId: 'qt-theory',
          questionTypeName: 'Lý thuyết nền tảng',
          cloId: 'clo',
          cloCode: 'CLO1',
          difficulty: 'easy',
          bloomLevel: 'Understand',
          maxPoints: 3.5,
          inputMode: 'VoiceOnly',
          transcriptBufferSeconds: null,
          hasFollowUp: false,
          maxFollowUpQuestions: 0,
        },
      ],
    },
    {
      id: 'sec-2',
      orderIndex: 2,
      title: 'Phân tích tình huống',
      description: null,
      durationMinutes: 18,
      slots: [
        {
          id: 'slot-2',
          sectionId: 'sec-2',
          slotOrderInSection: 1,
          globalOrderIndex: 2,
          questionTypeId: 'qt-case',
          questionTypeName: 'Tình huống thực tế',
          cloId: null,
          cloCode: null,
          difficulty: 'medium',
          bloomLevel: null,
          maxPoints: 3.0,
          inputMode: 'VoiceWithTranscriptEdit',
          transcriptBufferSeconds: 60,
          hasFollowUp: true,
          maxFollowUpQuestions: 2,
        },
        {
          id: 'slot-3',
          sectionId: 'sec-2',
          slotOrderInSection: 2,
          globalOrderIndex: 3,
          questionTypeId: 'qt-case',
          questionTypeName: 'Tình huống thực tế',
          cloId: 'clo',
          cloCode: 'CLO1',
          difficulty: 'hard',
          bloomLevel: 'Analyze',
          maxPoints: 3.5,
          inputMode: 'VoiceWithTranscriptEdit',
          transcriptBufferSeconds: 90,
          hasFollowUp: true,
          maxFollowUpQuestions: 2,
        },
      ],
    },
  ],
}
const clos = [
  {
    id: 'clo',
    courseId: 'course',
    cloCode: 'CLO1',
    description: 'Phân tích thuật toán',
    bloomLevel: 'Analyze' as const,
    orderIndex: 1,
    isActive: true,
    createdAt: '2026-01-01T00:00:00Z',
  },
]
const preparation: ExamPreparation = {
  id: 'prep',
  sessionId: 'session',
  title: 'Kỳ thi PRN231 FE',
  courseId: 'course',
  courseCode: 'PRN231',
  semesterId: 'term',
  semesterCode: 'FA26',
  examStructureId: 'structure',
  status: 'IN_PROGRESS',
  requiredSetCount: 2,
  approvedSetCount: 0,
  handedOverSetCount: 0,
  deadline: '2099-12-31T12:00:00Z',
  notes: 'Chuẩn bị đủ đề',
  requestedAt: '2026-11-20T00:00:00Z',
  handedOverAt: null,
  assignments: [
    {
      id: 'assignment',
      lecturerId: 'lecturer',
      lecturerName: 'Nguyễn An',
      structureId: 'structure',
      setCount: 2,
      deadline: '2099-12-30T12:00:00Z',
      notes: '',
      assignedAt: '2026-11-20T00:00:00Z',
      blueprint,
      draft: 0,
      pending: 2,
      needsRevision: 0,
      rejected: 0,
      approved: 0,
      handedOver: 0,
    },
  ],
}
function makePaper(id: string): ExamPaper {
  return {
    id,
    assignmentId: 'assignment',
    structureId: 'structure',
    courseId: 'course',
    sessionId: 'session',
    createdBy: 'lecturer',
    setCode: `DE-${id}`,
    status: 'SUBMITTED_FOR_REVIEW',
    reviewNotes: null,
    submittedAt: '2026-11-23T08:00:00Z',
    approvedAt: null,
    handedOverAt: null,
    generatedAt: '2026-11-22T08:00:00Z',
    isActive: true,
    questions: [1, 2, 3].map((index) => ({
      questionId: `${id}-${index}`,
      sourceQuestionId: `source-${index}`,
      orderIndex: index,
      title: `Tiêu đề câu ${index}`,
      content: `Nội dung câu ${index}`,
      bloomLevel: 'Apply',
      difficulty: 'medium',
      cloId: 'clo',
      sampleAnswer: `Đáp án câu ${index}`,
      imageUrl: null,
      imageDescription: null,
      rubricName: `Rubric câu ${index}`,
      totalMaxScore: 10,
      criteria: [
        {
          name: `Tiêu chí ${index}`,
          description: 'Giải thích đầy đủ',
          maxScore: 10,
          weight: 1,
          bloomLevel: 'Apply',
          orderIndex: 1,
        },
      ],
    })),
  }
}
let stored: ExamPaper[]
function Location() {
  const location = useLocation()
  return <output data-testid="location">{location.pathname}</output>
}
function mount(path = `${base}/session`) {
  render(
    <MemoryRouter initialEntries={[path]}>
      <Location />
      <Routes>
        <Route path={base} element={<ExamPreparationPage />} />
        <Route path={`${base}/:sessionId`} element={<ExamPreparationDetailPage />} />
      </Routes>
    </MemoryRouter>,
  )
}
beforeEach(() => {
  vi.resetAllMocks()
  auth.role = 'DepartmentHead'
  stored = [makePaper('01'), makePaper('02')]
  vi.mocked(service.list).mockImplementation(async () => [structuredClone(preparation)])
  vi.mocked(service.papers).mockImplementation(async () => structuredClone(stored))
  vi.mocked(service.blueprint).mockResolvedValue(blueprint)
  vi.mocked(service.similarity).mockImplementation(async (id) => ({
    examSetId: id,
    similarityPercent: 0,
    comparedPaper: null,
    questions: (stored.find((p) => p.id === id)?.questions ?? []).map((q) => ({
      questionId: q.questionId,
      orderIndex: q.orderIndex,
      percent: 0,
      band: 'LOW',
      matches: [],
    })),
  }))
  vi.mocked(service.capacity).mockResolvedValue({
    requiredSetCount: 2,
    reusePercent: 30,
    maxUses: 1,
    band: 'BALANCED',
    additionalQuestionsRequired: 0,
    suggestedReusePercent: 10,
    warning: null,
  })
  vi.mocked(service.updateReuse).mockResolvedValue({})
  vi.mocked(service.promoteQuestions).mockResolvedValue({})
  vi.mocked(service.bankCandidates).mockResolvedValue([])
  vi.mocked(service.history).mockResolvedValue([])
  vi.mocked(service.configure).mockResolvedValue({
    structureId: 'new-structure',
    updatedInPlace: false,
  })
  vi.mocked(service.assign).mockResolvedValue({ id: 'new-assignment' })
  vi.mocked(service.updateAssignment).mockResolvedValue({ id: 'assignment' })
  vi.mocked(service.deleteAssignment).mockResolvedValue(undefined)
  vi.mocked(service.handOver).mockResolvedValue({
    sessionId: 'session-1',
    handedOverCount: 1,
    totalActiveHandedOverCount: 1,
    handedOverSets: [],
    reuseWarnings: [],
  })
  vi.mocked(service.decide).mockImplementation(async (id, decision, notes) => {
    stored = stored.map((p) =>
      p.id === id
        ? {
            ...p,
            status:
              decision === 'approve'
                ? 'OFFICIAL'
                : decision === 'reject'
                  ? 'REJECTED'
                  : 'NEEDS_REVISION',
            reviewNotes: notes || null,
          }
        : p,
    )
    return {}
  })
  vi.mocked(officialExamService.getSessions).mockResolvedValue([
    {
      id: 'session',
      courseId: 'course',
      semesterId: 'term',
      title: preparation.title,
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
      id: 'term',
      code: 'FA26',
      name: 'Fall 2026',
      startDate: '2026-01-01',
      endDate: '2099-12-31',
      isActive: true,
    },
  ])
  vi.mocked(courseCloService.getManagedCourses).mockResolvedValue([
    { id: 'course', code: 'PRN231', name: 'Backend Development' },
  ])
  vi.mocked(courseCloService.list).mockResolvedValue(clos)
  vi.mocked(courseQuestionTypeService.list).mockResolvedValue(structuredClone(questionTypes))
  vi.mocked(officialBlueprintService.getVersion).mockResolvedValue(
    structuredClone(officialBlueprintV3),
  )
  vi.mocked(lecturerAssignmentService.offerings).mockResolvedValue([
    {
      courseOfferingId: 'offering',
      courseId: 'course',
      courseCode: 'PRN231',
      courseName: 'Backend',
      semesterId: 'term',
      semesterCode: 'FA26',
      isOfferingEnabled: true,
    },
  ])
  vi.mocked(lecturerAssignmentService.assignments).mockResolvedValue([])
})
afterEach(cleanup)

describe('Chuẩn bị đề thi trưởng bộ môn', () => {
  it('excludes drafts from all papers and ignores a stale draft-tab URL', async () => {
    stored.push({ ...makePaper('DRAFT'), status: 'DRAFT' })
    mount(`${base}/session?paperStatus=DRAFT`)
    expect(await screen.findByRole('button', { name: 'Xem bộ đề DE-01' })).toBeTruthy()
    expect(screen.queryByRole('tab', { name: /Bản nháp/ })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Xem bộ đề DE-DRAFT' })).toBeNull()
    const all = screen.getByRole('tab', { name: /^Tất cả/ })
    expect(screen.getByRole('tab', { name: /^Chờ duyệt/ })).toHaveAttribute('aria-selected', 'true')
    fireEvent.click(all)
    expect(all).toHaveAttribute('aria-selected', 'true')
    expect(within(all).getByText('2')).toBeTruthy()
  })

  it('excludes bank, delivered and outdated sets from list approval progress', async () => {
    const assignment = preparation.assignments[0]
    vi.mocked(service.list).mockResolvedValue([{
      ...preparation,
      requiredSetCount: 3,
      approvedSetCount: 3,
      handedOverSetCount: 1,
      assignments: [
        { ...assignment, approved: 2, handedOver: 1 },
        { ...assignment, id: 'old', structureId: 'old', approved: 1 },
      ],
    }])
    mount(base)
    fireEvent.click(await screen.findByRole('tab', { name: /^Tất cả/ }))
    const row = await screen.findByRole('link', { name: /Kỳ thi PRN231 FE/ })
    expect(within(row).getByRole('progressbar')).toHaveAttribute('value', '1')
    expect(row).toHaveTextContent('1/3 bộ')
  })
  it.each(['CONFIGURED', 'READY_FOR_HANDOVER'] as const)(
    'shows %s without lecturer assignments as unassigned',
    async (status) => {
      vi.mocked(service.list).mockResolvedValue([{ ...preparation, status, assignments: [] }])
      mount(base)
      expect(await screen.findByRole('link', { name: /Kỳ thi PRN231 FE/ })).toBeVisible()
      expect(screen.getByRole('tab', { name: /^Chưa phân công/ })).toHaveTextContent('1')
      expect(screen.getByRole('tab', { name: /^Đang chuẩn bị/ })).toHaveTextContent('0')
    },
  )
  it('includes ready sessions in the preparing tab on legacy links', async () => {
    vi.mocked(service.list).mockResolvedValue([{ ...preparation, status: 'READY_FOR_HANDOVER' }])
    mount(base + '?status=READY_FOR_HANDOVER')
    expect(await screen.findByRole('link', { name: /Kỳ thi PRN231 FE/ })).toBeVisible()
    const tab = screen.getByRole('tab', { name: /^Đang chuẩn bị/ })
    expect(tab).toHaveAttribute('aria-selected', 'true')
    expect(within(tab).getByText('1')).toBeVisible()
    expect(screen.queryByRole('tab', { name: /^Đủ đề/ })).toBeNull()
  })
  it('defaults to current semester and links the request to its detail', async () => {
    mount(base)
    expect(await screen.findByRole('tab', { name: /^Chưa phân công/ })).toHaveAttribute('aria-selected', 'true')
    fireEvent.click(screen.getByRole('tab', { name: /^Tất cả/ }))
    expect(screen.getByRole('tab', { name: /^Tất cả/ })).toHaveAttribute('aria-selected', 'true')
    const row = await screen.findByRole('link', { name: /Kỳ thi PRN231 FE/ })
    expect(row).toHaveAttribute('href', `${base}/session`)
    expect(screen.getByRole('button', { name: 'Học kỳ' })).toHaveTextContent('Fall 2026')
    fireEvent.click(row)
    expect(await screen.findByRole('heading', { name: 'Danh sách bộ đề' })).toBeTruthy()
  })
  it.each([base, `${base}/session`])(
    'does not fetch preparation data for a foreign role: %s',
    async (path) => {
      auth.role = 'Student'
      mount(path)
      expect(screen.getByRole('alert')).toHaveTextContent('không có quyền')
      expect(service.list).not.toHaveBeenCalled()
      expect(officialExamService.getSessions).not.toHaveBeenCalled()
    },
  )
  it('distinguishes API errors from empty state', async () => {
    vi.mocked(service.list).mockRejectedValueOnce(new Error('Không kết nối được máy chủ'))
    mount(base)
    expect(await screen.findByText('Chưa thể hiển thị dữ liệu')).toBeVisible()
    expect(screen.getByRole('button', { name: 'Làm mới' })).toBeEnabled()
    expect(screen.queryByText('Chưa có yêu cầu chuẩn bị đề')).toBeNull()
  })
  it('shows a shared empty state when no request exists', async () => {
    vi.mocked(service.list).mockResolvedValue([])
    mount(base)
    expect(await screen.findByText('Chưa có yêu cầu chuẩn bị đề')).toBeTruthy()
  })
  it('reviews every question in one drawer without changing the page URL', async () => {
    mount()
    fireEvent.click(await screen.findByRole('button', { name: 'Xem bộ đề DE-01' }))
    const drawer = await screen.findByRole('dialog', { name: 'Xem và duyệt bộ đề' })
    expect(drawer).not.toHaveAttribute('aria-modal', 'true')
    expect(within(drawer).getByText('Nội dung câu 1')).toBeTruthy()
    fireEvent.click(within(drawer).getByRole('tab', { name: /^Câu 2/ }))
    expect(within(drawer).getByText('Nội dung câu 2')).toBeTruthy()
    expect(within(drawer).getByText('Đáp án câu 2')).toBeTruthy()
    expect(within(drawer).getByText('Rubric câu 2')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Xem bộ đề DE-02' }))
    const nextDrawer = await screen.findByRole('dialog', { name: 'Xem và duyệt bộ đề' })
    expect(within(nextDrawer).getByRole('heading', { name: 'DE-02' })).toBeInTheDocument()
    expect(screen.getByTestId('location')).toHaveTextContent(`${base}/session`)
  })
  it('keeps question numbering, weighted items and hides seen progress across sections', async () => {
    stored[0].questions.forEach((q, index) => {
      q.sectionOrderIndex = index ? 2 : 1
      q.sectionTitle = index ? 'Thực hành' : 'Lý thuyết'
      q.maxPoints = [4, 3, 3][index]
    })
    stored[0].questions[1].authoringConfigJson = JSON.stringify({
      presentation: { groups: [{ label: 'Reading', count: 1 }, { label: 'Listening', count: 1 }] },
    })
    stored[0].questions[1].items = [1, 2].map(i => ({
      id: 'item-' + i, orderIndex: i, internalWeight: i, promptText: 'Nội dung ý ' + i,
      expectedAnswer: 'Đáp án ý ' + i, scoringNotes: null, promptTtsAudioKey: null,
    }))
    mount()
    fireEvent.click(await screen.findByRole('button', { name: 'Xem bộ đề DE-01' }))
    const drawer = within(await screen.findByRole('dialog', { name: 'Xem và duyệt bộ đề' }))
    expect(drawer.queryByRole('tab', { name: /^Câu 2/ })).toBeNull()
    fireEvent.click(drawer.getByRole('button', { name: 'Phần thi' }))
    fireEvent.click(await screen.findByRole('option', { name: /Thực hành/ }))
    expect(drawer.getByText('6.00 đ')).toBeInTheDocument()
    expect(drawer.getByRole('tab', { name: /^Câu 2/ })).toHaveAttribute('aria-selected', 'true')
    expect(drawer.getByRole('tab', { name: /^Ý 1/ })).toHaveTextContent('(1.00 đ)')
    expect(drawer.getByText('Nội dung ý 1')).toHaveTextContent('Reading')
    const secondItem = drawer.getByRole('tab', { name: /^Ý 2/ })
    expect(secondItem).toHaveTextContent('(2.00 đ)')
    fireEvent.click(secondItem)
    expect(drawer.getByText('Nội dung ý 2')).toHaveTextContent('Listening')
    expect(drawer.getByText('Đáp án ý 2')).toBeInTheDocument()
    expect(drawer.getAllByText('Nội dung câu 2')).toHaveLength(1)
    expect(drawer.queryByRole('progressbar')).toBeNull()
    fireEvent.click(drawer.getByRole('tab', { name: /^Câu 3/ }))
    expect(drawer.queryByText('Đáp án ý 2')).toBeNull()
    expect(drawer.queryByRole('progressbar')).toBeNull()
  })

  it('advances to the next pending set and closes after approving the last one', async () => {
    mount()
    fireEvent.click(await screen.findByRole('button', { name: 'Xem bộ đề DE-01' }))
    const approve = await screen.findByRole('button', { name: 'Duyệt bộ đề' })
    await waitFor(() => expect(approve).not.toBeDisabled())
    fireEvent.click(approve)
    await waitFor(() => expect(service.decide).toHaveBeenCalledWith('01', 'approve', ''))
    expect(
      await within(screen.getByRole('dialog', { name: 'Xem và duyệt bộ đề' })).findByRole(
        'heading',
        { name: 'DE-02' },
      ),
    ).toBeTruthy()
    expect(service.decide).toHaveBeenCalledTimes(1)
    const lastApprove = screen.getByRole('button', { name: 'Duyệt bộ đề' })
    await waitFor(() => expect(lastApprove).not.toBeDisabled())
    fireEvent.click(lastApprove)
    await waitFor(() => {
      expect(service.decide).toHaveBeenCalledWith('02', 'approve', '')
      expect(screen.queryByRole('dialog', { name: 'Xem và duyệt bộ đề' })).toBeNull()
    })
  })
  it('keeps the current paper pending when approval fails', async () => {
    vi.mocked(service.decide).mockRejectedValueOnce(new Error('Bộ đề đã được thay đổi'))
    mount()
    fireEvent.click(await screen.findByRole('button', { name: 'Xem bộ đề DE-01' }))
    const drawer = screen.getByRole('dialog', { name: 'Xem và duyệt bộ đề' })
    const approve = within(drawer).getByRole('button', { name: 'Duyệt bộ đề' })
    await waitFor(() => expect(approve).not.toBeDisabled())
    fireEvent.click(approve)
    expect(await within(drawer).findByRole('alert')).toHaveTextContent('Bộ đề đã được thay đổi')
    expect(within(drawer).getByRole('heading', { name: 'DE-01' })).toBeTruthy()
    expect(within(drawer).getByText('Chờ duyệt')).toBeTruthy()
  })
  it('requires a successful duplicate check before approving and allows retry', async () => {
    vi.mocked(service.similarity).mockRejectedValueOnce(new Error('Mất kết nối'))
    mount()
    fireEvent.click(await screen.findByRole('button', { name: 'Xem bộ đề DE-01' }))
    const drawer = screen.getByRole('dialog', { name: 'Xem và duyệt bộ đề' })
    expect(await within(drawer).findByRole('alert')).toHaveTextContent('Chưa đối chiếu được bộ đề')
    expect(within(drawer).getByRole('button', { name: 'Duyệt bộ đề' })).toBeDisabled()
    fireEvent.click(within(drawer).getByRole('button', { name: 'Thử lại' }))
    await waitFor(() =>
      expect(within(drawer).getByRole('button', { name: 'Duyệt bộ đề' })).not.toBeDisabled(),
    )
  })
  it('requires revision notes and preserves the open modal on API failure', async () => {
    vi.mocked(service.decide).mockRejectedValueOnce(new Error('Máy chủ chưa xử lý được'))
    mount()
    fireEvent.click(await screen.findByRole('button', { name: 'Xem bộ đề DE-01' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Yêu cầu sửa' }))
    const form = screen.getByRole('dialog', { name: 'Yêu cầu chỉnh sửa' })
    fireEvent.submit(form.querySelector('form')!)
    expect(await within(form).findByText('Vui lòng nhập phản hồi cho giảng viên.')).toBeTruthy()
    expect(service.decide).not.toHaveBeenCalled()
    fireEvent.change(within(form).getByLabelText('Phản hồi cho giảng viên'), {
      target: { value: 'Làm rõ tiêu chí chấm' },
    })
    fireEvent.submit(form.querySelector('form')!)
    expect(await within(form).findByRole('alert')).toHaveTextContent('Máy chủ chưa xử lý được')
    expect(within(form).getByLabelText('Phản hồi cho giảng viên')).toHaveValue(
      'Làm rõ tiêu chí chấm',
    )
  })
  it('shows duplicates on the source question but does not block approval', async () => {
    vi.mocked(service.similarity).mockResolvedValue({
      examSetId: '01',
      similarityPercent: 80,
      comparedPaper: {
        examSetId: 'old',
        setCode: 'DE-CU',
        sessionId: 'old-session',
        sessionTitle: 'Thi lại kỳ trước',
        semesterCode: 'SU26',
        questionCount: 3,
      },
      questions: [
        {
          questionId: '01-2',
          orderIndex: 2,
          percent: 100,
          band: 'VERY_HIGH',
          matches: [
            {
              questionId: 'old-q',
              examSetId: 'old',
              setCode: 'DE-CU',
              sessionTitle: 'Thi lại kỳ trước',
              semesterCode: 'SU26',
              title: 'Câu cũ',
              content: 'Nội dung đối chiếu',
              percent: 100,
              sameSource: true,
              orderIndex: 1,
            },
          ],
        },
      ],
    })
    mount()
    fireEvent.click(await screen.findByRole('button', { name: 'Xem bộ đề DE-01' }))
    fireEvent.click(await screen.findByRole('tab', { name: /^Câu 2/ }))
    expect(await screen.findByText('Tương đồng rất cao · DE-CU')).toBeTruthy()
    const overall = screen.getByRole('region', { name: 'Tương đồng bộ đề' })
    expect(within(overall).getByText('80%')).toBeInTheDocument()
    expect(within(screen.getByRole('tab', { name: /^Câu 2/ })).getByText('100%')).toBeInTheDocument()
    expect(within(screen.getByRole('tab', { name: /^Câu 1/ })).getByText('chưa có dữ liệu')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Lịch sử xử lý' })).toBeNull()
    fireEvent.click(screen.getByText('Xem câu đối chiếu'))
    expect(screen.getByText('Nội dung đối chiếu')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Duyệt bộ đề' })).not.toBeDisabled()
  })
  it('M3-5: renders "Tương đồng cao" in yellow band (70-79%) at 75%', async () => {
    vi.mocked(service.similarity).mockResolvedValue({
      examSetId: '01',
      similarityPercent: 75,
      comparedPaper: {
        examSetId: 'old',
        setCode: 'DE-CU',
        sessionId: 'old-session',
        sessionTitle: 'Thi lại kỳ trước',
        semesterCode: 'SU26',
        questionCount: 3,
      },
      questions: [],
    })
    mount()
    fireEvent.click(await screen.findByRole('button', { name: 'Xem bộ đề DE-01' }))
    expect(await screen.findByText('Tương đồng cao · DE-CU')).toBeTruthy()
  })
  it('shows only the overall percentage below 70 and hides comparison details', async () => {
    vi.mocked(service.similarity).mockResolvedValue({
      examSetId: '01',
      similarityPercent: 69,
      comparedPaper: {
        examSetId: 'old',
        setCode: 'HIDDEN-OLD',
        sessionId: 'old',
        sessionTitle: 'Kỳ thi trước',
        semesterCode: 'SU26',
        questionCount: 3,
      },
      questions: [],
    })
    mount()
    fireEvent.click(await screen.findByRole('button', { name: 'Xem bộ đề DE-01' }))
    expect(await screen.findByText('69%')).toBeTruthy()
    expect(screen.queryByText('Xem câu đối chiếu')).toBeNull()
    expect(screen.queryByText('HIDDEN-OLD')).toBeNull()
  })
  it('keeps the approved paper open for bank selection before advancing to the next paper', async () => {
    vi.mocked(service.decide).mockImplementationOnce(async (id) => {
      stored = stored.map((p) => (p.id === id ? { ...p, status: 'OFFICIAL' } : p))
      return {
        bankCandidates: [
          {
            questionId: '01-1',
            sourceQuestionId: 'source-1',
            title: 'Câu mới ít tương đồng',
            similarityPercent: 20,
            band: 'LOW',
            recommendation: 'CAN_ADD',
            comparedQuestionId: null,
            comparedTitle: null,
            comparedContent: null,
          },
        ],
      }
    })
    vi.mocked(service.promoteQuestions).mockRejectedValueOnce(
      new Error('Không thể thêm, vui lòng thử lại'),
    )
    mount()
    fireEvent.click(await screen.findByRole('button', { name: 'Xem bộ đề DE-01' }))
    const approve = screen.getByRole('button', { name: 'Duyệt bộ đề' })
    await waitFor(() => expect(approve).not.toBeDisabled())
    fireEvent.click(approve)
    const popup = await screen.findByRole('dialog', { name: 'Thêm câu vào ngân hàng' })
    expect(
      within(screen.getByRole('dialog', { name: 'Xem và duyệt bộ đề' })).getByRole('heading', {
        name: 'DE-01',
      }),
    ).toBeTruthy()
    expect(within(popup).getByRole('checkbox')).toBeChecked()
    fireEvent.click(within(popup).getByRole('button', { name: 'Thêm vào ngân hàng' }))
    expect(await within(popup).findByRole('alert')).toHaveTextContent('Không thể thêm')
    expect(service.decide).toHaveBeenCalledTimes(1)
    fireEvent.click(within(popup).getByRole('button', { name: 'Thêm vào ngân hàng' }))
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Thêm câu vào ngân hàng' })).toBeNull(),
    )
    expect(service.promoteQuestions).toHaveBeenCalledWith('01', ['01-1'])
    expect(await screen.findByRole('heading', { name: 'DE-02' })).toBeTruthy()
  })
  it('retains the last shortage while a new reuse ratio is being checked', async () => {
    const warning = 'Ngân hàng hiện thiếu ít nhất 2 câu hỏi để đáp ứng cấu hình.'
    vi.mocked(service.capacity)
      .mockResolvedValueOnce({
        requiredSetCount: 2,
        reusePercent: 30,
        maxUses: 1,
        band: 'BALANCED',
        additionalQuestionsRequired: 2,
        suggestedReusePercent: 50,
        warning,
      })
      .mockImplementationOnce(() => new Promise(() => {}))
    render(
      <ExamBlueprintDialog
        sessionId="session"
        current={blueprint}
        clos={clos}
        locked={false}
        onClose={vi.fn()}
        onSaved={vi.fn()}
        reusePercent={30}
        requiredSetCount={2}
      />,
    )
    expect(await screen.findByText(warning)).toBeTruthy()
    fireEvent.change(screen.getByRole('slider', { name: 'Tỷ lệ tái sử dụng thanh trượt' }), {
      target: { value: '50' },
    })
    expect(screen.getByText(warning)).toBeTruthy()
    expect(
      screen.getByRole('button', { name: 'Dùng tỷ lệ 50% để đáp ứng ngân hàng hiện tại' }),
    ).toBeDisabled()
    await waitFor(() => expect(service.capacity).toHaveBeenCalledTimes(2))
    expect(screen.getByText(warning)).toBeTruthy()
    expect(screen.getByLabelText('Đang cập nhật kết quả kiểm tra')).toBeTruthy()
  })
  it('previews a general shortage and changes reuse policy without creating a blueprint', async () => {
    vi.mocked(service.capacity).mockResolvedValue({
      requiredSetCount: 2,
      reusePercent: 40,
      maxUses: 1,
      band: 'HIGH_REUSE',
      additionalQuestionsRequired: 5,
      suggestedReusePercent: null,
      warning: 'Ngân hàng hiện thiếu ít nhất 5 câu hỏi để đáp ứng cấu hình.',
    })
    render(
      <ExamBlueprintDialog
        sessionId="session"
        current={blueprint}
        clos={clos}
        locked={false}
        onClose={vi.fn()}
        onSaved={vi.fn()}
        reusePercent={30}
        requiredSetCount={2}
      />,
    )
    fireEvent.change(screen.getByRole('slider', { name: 'Tỷ lệ tái sử dụng thanh trượt' }), {
      target: { value: '40' },
    })
    expect(
      await screen.findByText('Ngân hàng hiện thiếu ít nhất 5 câu hỏi để đáp ứng cấu hình.'),
    ).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Lưu thay đổi' }))
    await waitFor(() => expect(service.updateReuse).toHaveBeenCalledWith('session', 40))
    expect(service.configure).not.toHaveBeenCalled()
  })
  it('does not show old feedback on a pending paper and disables editing after session closes, while allowing supplemental review when session is still scheduled', async () => {
    stored[0].reviewNotes = 'Phản hồi cũ'
    vi.mocked(service.list).mockResolvedValue([
      { ...preparation, status: 'HANDED_OVER', handedOverAt: '2026-11-24T00:00:00Z' },
    ])
    // While session is still scheduled (MF-04 v3), TBM can still review supplemental sets
    mount()
    fireEvent.click(await screen.findByRole('button', { name: 'Xem bộ đề DE-01' }))
    expect(screen.queryByText('Phản hồi cũ')).toBeNull()
    expect(screen.getByRole('button', { name: 'Duyệt bộ đề' })).toBeInTheDocument()
    const header = screen.getByRole('progressbar', { name: 'Tiến độ chuẩn bị đề' }).closest('header')!
    expect(within(header).getByText(/^Hạn bàn giao/)).toBeVisible()
    const timestamp = within(header).getByText(/24\/11\/2026/)
    expect(timestamp).toBeVisible()
    expect(timestamp.parentElement).toHaveTextContent(/Đã bàn giao\s*\d{2}:\d{2}/)
    expect(within(header).queryByText('Chi tiết bàn giao')).toBeNull()
    expect(screen.queryByRole('button', { name: /Bàn giao \(/ })).toBeNull()
    cleanup()

    // Once session is no longer scheduled (e.g. completed), review editing is locked
    vi.mocked(officialExamService.getSessions).mockResolvedValue([
      {
        id: 'session',
        courseId: 'course',
        semesterId: 'term',
        title: preparation.title,
        examDate: '2099-12-31',
        examAttemptType: 'FE',
        hasFollowUp: false,
        maxFollowUpQuestions: 2,
        examInputMode: 'VoiceWithTranscriptEdit',
        transcriptBufferSeconds: 60,
        status: 'completed',
      },
    ])
    mount()
    fireEvent.click(await screen.findByRole('button', { name: 'Xem bộ đề DE-01' }))
    expect(screen.queryByText('Phản hồi cũ')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Duyệt bộ đề' })).toBeNull()
  })
  it('counts only approved papers under the current blueprint toward delivery', async () => {
    stored[0].status = 'OFFICIAL'
    stored[0].structureId = 'old'
    stored[1].status = 'OFFICIAL'
    mount()
    fireEvent.click(await screen.findByRole('tab', { name: /^Đã duyệt/ }))
    expect(await screen.findByText('Cấu trúc cũ')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Bàn giao (1/2)' }))
    const dialog = within(await screen.findByRole('dialog', { name: 'Chọn bộ đề bàn giao' }))
    expect(dialog.getByText('1/2')).toBeVisible()
    expect(dialog.getByRole('button', { name: 'Bàn giao bộ đề' })).toBeDisabled()
  })
  it('requires enough selected approved sets before confirming delivery', async () => {
    stored.forEach((p) => {
      p.status = 'OFFICIAL'
    })
    mount()
    fireEvent.click(await screen.findByRole('button', { name: 'Bàn giao (2/2)' }))
    const dialog = screen.getByRole('dialog', { name: 'Chọn bộ đề bàn giao' })
    const boxes = within(dialog).getAllByRole('checkbox')
    fireEvent.click(boxes[0])
    expect(within(dialog).getByRole('button', { name: 'Bàn giao bộ đề' })).toBeDisabled()
    fireEvent.click(boxes[0])
    fireEvent.click(within(dialog).getByRole('button', { name: 'Bàn giao bộ đề' }))
    await waitFor(() =>
      expect(service.handOver).toHaveBeenCalledWith(
        'session',
        expect.arrayContaining(['01', '02']),
      ),
    )
  })
  it('saves follow-up settings from the blueprint form with updateInPlace=true when no active papers and blocks invalid counts', async () => {
    const saved = vi.fn()
    const session = (await officialExamService.getSessions())[0]
    render(
      <ExamBlueprintDialog
        sessionId="session"
        session={session}
        current={blueprint}
        clos={clos}
        locked={false}
        hasActivePapers={false}
        onClose={vi.fn()}
        onSaved={saved}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Chỉnh sửa cấu trúc' }))
    fireEvent.click(screen.getByRole('switch', { name: 'Câu hỏi phụ' }))
    fireEvent.change(screen.getByLabelText('Số câu phụ tối đa'), { target: { value: '6' } })
    fireEvent.submit(document.getElementById('exam-blueprint')!)
    expect(screen.getByText('Số câu hỏi phụ phải từ 1 đến 5.')).toBeTruthy()
    expect(officialExamService.configureFollowUp).not.toHaveBeenCalled()
    expect(service.configure).not.toHaveBeenCalled()
    fireEvent.change(screen.getByLabelText('Số câu phụ tối đa'), { target: { value: '3' } })
    fireEvent.submit(document.getElementById('exam-blueprint')!)
    await waitFor(() => expect(saved).toHaveBeenCalled())
    expect(officialExamService.configureFollowUp).toHaveBeenCalledWith('session', {
      hasFollowUp: true,
      maxFollowUpQuestions: 3,
    })
    expect(service.configure).toHaveBeenCalledWith(
      'session',
      expect.objectContaining({
        totalQuestions: 3,
        easyCount: 1,
        mediumCount: 1,
        hardCount: 1,
        updateInPlace: true,
      }),
    )
  })
  it('warns and submits updateInPlace=false when editing blueprint with active papers', async () => {
    const saved = vi.fn()
    render(
      <ExamBlueprintDialog
        sessionId="session"
        current={blueprint}
        clos={clos}
        locked={false}
        hasActivePapers
        onClose={vi.fn()}
        onSaved={saved}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Tạo phiên bản mới' }))
    expect(screen.getByText(/tạo phiên bản cấu trúc mới/i)).toBeTruthy()
    fireEvent.submit(document.getElementById('exam-blueprint')!)
    await waitFor(() => expect(saved).toHaveBeenCalled())
    expect(service.configure).toHaveBeenCalledWith(
      'session',
      expect.objectContaining({
        updateInPlace: false,
      }),
    )
  })
  it('validates difficulty distribution and duration bounds (1-20 questions, 5-180 minutes) inline', async () => {
    render(
      <ExamBlueprintDialog
        sessionId="session"
        current={blueprint}
        clos={clos}
        locked={false}
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Chỉnh sửa cấu trúc' }))
    const form =
      screen.getByRole('button', { name: 'Lưu cấu trúc' }).closest('form') ??
      document.getElementById('exam-blueprint')!

    for (const key of ['easyCount', 'mediumCount', 'hardCount'])
      fireEvent.change(document.getElementById('blueprint-' + key)!, { target: { value: '0' } })
    fireEvent.submit(form)
    expect(await screen.findByText('Tổng số câu phải là số nguyên từ 1 đến 20.')).toBeTruthy()
    expect(service.configure).not.toHaveBeenCalled()

    fireEvent.change(document.getElementById('blueprint-easyCount')!, { target: { value: '21' } })
    fireEvent.submit(form)
    expect(await screen.findByText('Tổng số câu phải là số nguyên từ 1 đến 20.')).toBeTruthy()
    expect(service.configure).not.toHaveBeenCalled()

    fireEvent.change(document.getElementById('blueprint-easyCount')!, { target: { value: '3' } })
    fireEvent.change(document.getElementById('blueprint-duration')!, { target: { value: '4' } })
    fireEvent.submit(form)
    expect(await screen.findByText('Thời gian làm bài phải từ 5 đến 180 phút.')).toBeTruthy()
    expect(service.configure).not.toHaveBeenCalled()

    fireEvent.change(document.getElementById('blueprint-duration')!, { target: { value: '181' } })
    fireEvent.submit(form)
    expect(await screen.findByText('Thời gian làm bài phải từ 5 đến 180 phút.')).toBeTruthy()
    expect(service.configure).not.toHaveBeenCalled()
  })
  it('assigns multiple lecturers with shared deadline and individual quotas in one request', async () => {
    vi.mocked(lecturerAssignmentService.assignments).mockResolvedValue([
      {
        lecturerId: 'teacher-a',
        fullName: 'Teacher A',
        email: 'a@test.local',
        isActive: true,
        semesterId: 'term',
        semesterCode: 'FA26',
        courseOfferingId: 'offering',
      },
      {
        lecturerId: 'teacher-b',
        fullName: 'Teacher B',
        email: 'b@test.local',
        isActive: true,
        semesterId: 'term',
        semesterCode: 'FA26',
        courseOfferingId: 'offering',
      },
    ])
    const onSaved = vi.fn()
    render(
      <ExamAssignmentDialog
        preparation={preparation}
        offeringId="offering"
        onClose={vi.fn()}
        onSaved={onSaved}
      />,
    )
    fireEvent.click(await screen.findByRole('checkbox', { name: /Teacher A/ }))
    fireEvent.click(screen.getByRole('checkbox', { name: /Teacher B/ }))
    fireEvent.change(screen.getByLabelText('Số bộ đề của Teacher B'), { target: { value: '2' } })
    fireEvent.click(screen.getByRole('button', { name: 'Phân công 2 giảng viên · 3 bộ đề' }))
    await waitFor(() => expect(onSaved).toHaveBeenCalled())
    expect(service.assignBatch).toHaveBeenCalledWith(
      'session',
      expect.objectContaining({
        structureId: 'structure',
        lecturers: [
          { lecturerId: 'teacher-a', setCount: 1 },
          { lecturerId: 'teacher-b', setCount: 2 },
        ],
      }),
    )
  })
  it('shows an empty state instead of an alert when no lecturer is available', async () => {
    render(
      <ExamAssignmentDialog
        preparation={preparation}
        offeringId="offering"
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />,
    )
    expect(await screen.findByText('Không có giảng viên để phân công')).toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByRole('button', { name: 'Giao soạn đề' })).toBeDisabled()
  })

  it('uses clean 2-tab Hai layout and opens read-only Official Blueprint v3 dialog linking to course blueprint tab', async () => {
    stored = []
    vi.mocked(service.list).mockResolvedValue([
      {
        ...preparation,
        assignments: preparation.assignments.map((a) => ({ ...a, pending: 0 })),
      },
    ])
    mount(`${base}/session`)
    expect(await screen.findByRole('tab', { name: 'Bộ đề' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('tab', { name: 'Phân công' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Giao giảng viên soạn đề' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Câu hỏi phụ' })).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Xem khung đề' }))
    const viewDialog = await screen.findByRole('dialog', {
      name: 'Xem khung đề',
    })
    expect(await within(viewDialog).findByRole('heading', { name: 'Khung đề thi thật PRN231' })).toBeVisible()
    expect(within(viewDialog).getByText('Hạn nộp')).toBeVisible()
    expect(within(viewDialog).getByText('Chỉ tiêu')).toBeVisible()
    expect(within(viewDialog).getByText(/Phần 1: Lý thuyết nền tảng/).closest('details')).toHaveAttribute('open')
    const second = within(viewDialog).getByText(/Phần 2: Phân tích tình huống/)
    expect(second.closest('details')).not.toHaveAttribute('open')
    fireEvent.click(second)
    expect(second.closest('details')).toHaveAttribute('open')
    expect(within(viewDialog).getByText(/Phần 2: Phân tích tình huống/)).toBeTruthy()
    expect(within(viewDialog).getAllByText('3.50 đ')).toHaveLength(2)
    expect(within(viewDialog).getByText('3.00 đ')).toBeTruthy()
    expect(within(viewDialog).getByText(/Mức Bloom linh hoạt/)).toBeTruthy()
    expect(within(viewDialog).getByText(/Bất kỳ CLO/)).toBeTruthy()
    expect(within(viewDialog).getByText('Chỉ ghi âm')).toBeTruthy()
    expect(within(viewDialog).getByText('Sửa nhận diện 60s')).toBeTruthy()
    expect(within(viewDialog).queryByRole('button', { name: 'Chỉnh sửa cấu trúc' })).toBeNull()
    expect(within(viewDialog).queryByRole('button', { name: 'Lưu cấu trúc' })).toBeNull()

    const editLink = within(viewDialog).getByRole('link', {
      name: /Chỉnh sửa tại Khung đề thi thật/,
    })
    expect(editLink).toHaveAttribute('href', '/department-head/courses/course?tab=blueprint&sessionId=session')
    expect(service.configure).not.toHaveBeenCalled()
    expect(officialExamService.configureFollowUp).not.toHaveBeenCalled()
  })

  it('links directly to DepartmentCourseDetailPage blueprint tab when no structure exists and retries on v3 blueprint error', async () => {
    stored = []
    vi.mocked(service.list).mockResolvedValueOnce([
      {
        ...preparation,
        examStructureId: null,
        status: 'REQUESTED',
        assignments: [],
      },
    ])
    mount(`${base}/session`)

    const setupLink = await screen.findByRole('link', { name: /Thiết lập Khung đề/ })
    expect(setupLink).toHaveAttribute('href', '/department-head/courses/course?tab=blueprint&sessionId=session')
    cleanup()

    vi.mocked(officialBlueprintService.getVersion)
      .mockRejectedValueOnce(new Error('Không kết nối được dịch vụ khung đề'))
      .mockResolvedValueOnce(structuredClone(officialBlueprintV3))
    mount(`${base}/session`)
    fireEvent.click(await screen.findByRole('button', { name: 'Xem khung đề' }))
    const dialog = await screen.findByRole('dialog', { name: 'Xem khung đề' })
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'Không kết nối được dịch vụ khung đề',
    )
    fireEvent.click(within(dialog).getByRole('button', { name: 'Thử lại' }))
    expect(await within(dialog).findByText(/Phần 1: Lý thuyết nền tảng/)).toBeTruthy()
  })

  it('opens preparations without duplicate tabs for legacy ?view=structures', async () => {
    mount(`${base}?view=structures`)
    expect(screen.queryByRole('tab', { name: 'Ngân hàng đề' })).toBeNull()
    fireEvent.click(await screen.findByRole('tab', { name: /^Đang chuẩn bị/ }))
    expect(await screen.findByRole('link', { name: /Kỳ thi PRN231 FE/ })).toBeTruthy()
  })

  it('keeps archived sample sets out of preparation actions', async () => {
    stored.push({ ...makePaper('sample'), setCode: 'MAU-PRN231', isSampleSet: true })
    mount(`${base}/session`)
    expect(await screen.findByRole('button', { name: 'Xem khung đề' })).toBeVisible()
    expect(screen.queryByRole('button', { name: /đề mẫu/i })).toBeNull()
    expect(screen.queryByText(/MAU-PRN231/)).toBeNull()
  })

  it('edits and deletes lecturer authoring assignments on Step 2', async () => {
    vi.mocked(service.list).mockResolvedValue([
      {
        ...preparation,
        assignments: [
          ...preparation.assignments,
          {
            id: 'assignment-empty',
            lecturerId: 'lecturer-2',
            lecturerName: 'Trần Bình',
            structureId: 'structure',
            setCount: 1,
            deadline: '2099-12-30T12:00:00Z',
            notes: '',
            assignedAt: '2026-11-21T00:00:00Z',
            blueprint,
            draft: 0,
            pending: 0,
            needsRevision: 0,
            rejected: 0,
            approved: 0,
            handedOver: 0,
          },
        ],
      },
    ])

    mount(`${base}/session?tab=assignments`)
    expect(await screen.findByRole('button', { name: 'Gỡ phân công Nguyễn An' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Gỡ phân công Trần Bình' })).not.toBeDisabled()

    fireEvent.click(screen.getByRole('button', { name: 'Sửa phân công Nguyễn An' }))
    const editDialog = await screen.findByRole('dialog', { name: 'Chỉnh sửa phân công soạn đề' })
    fireEvent.change(within(editDialog).getByLabelText('Số bộ đề được giao'), {
      target: { value: '3' },
    })
    fireEvent.change(within(editDialog).getByLabelText('Ghi chú cho giảng viên'), {
      target: { value: 'Ưu tiên CLO1' },
    })
    fireEvent.click(within(editDialog).getByRole('button', { name: 'Lưu thay đổi' }))
    await waitFor(() =>
      expect(service.updateAssignment).toHaveBeenCalledWith(
        'assignment',
        expect.objectContaining({
          setCount: 3,
          notes: 'Ưu tiên CLO1',
        }),
      ),
    )

    fireEvent.click(await screen.findByRole('button', { name: 'Gỡ phân công Trần Bình' }))
    const confirmDialog = await screen.findByRole('alertdialog')
    fireEvent.click(within(confirmDialog).getByRole('button', { name: 'Gỡ phân công' }))
    await waitFor(() => expect(service.deleteAssignment).toHaveBeenCalledWith('assignment-empty'))
  })

  it('displays red colliding SetCodes banner in ExamPaperReviewDrawer and executes CourseBankCurationPanel workflow', async () => {
    stored[0] = {
      ...stored[0],
      overlapSeverity: 'RED_APPROVED',
      redOverlapQuestionCount: 1,
      questions: stored[0].questions.map((q, idx) =>
        idx === 0 ? { ...q, overlapSeverity: 'RED_APPROVED', duplicateInSets: ['DE-99'] } : q,
      ),
    }
    mount(`${base}/session`)
    fireEvent.click(await screen.findByRole('button', { name: 'Xem bộ đề DE-01' }))
    const banner = await screen.findByRole('region', { name: 'Cảnh báo trùng câu giữa các bộ đề' })
    expect(banner).toHaveTextContent('DE-99')
    cleanup()

    vi.mocked(service.getBankCurationCandidates).mockResolvedValue({
      courseId: 'course',
      courseCode: 'PRN231',
      totalPendingCount: 1,
      redCount: 1,
      yellowCount: 0,
      clearCount: 0,
      items: [
        {
          questionId: 'cand-1',
          title: 'Câu tạo tay trùng cao',
          content: 'Nội dung câu tạo tay cần kiểm tra trùng lặp với kho đề.',
          difficulty: 'medium',
          bloomLevel: 'Apply',
          cloId: 'clo',
          cloCode: 'CLO1',
          approvalStatus: 'APPROVED',
          bankCurationStatus: 'PENDING_CURATION',
          submittedBy: 'lecturer',
          submittedByName: 'Nguyễn An',
          sourceSetCodes: ['DE-01'],
          createdAt: '2026-11-23T08:00:00Z',
          maxSimilarityScore: 0.85,
          maxSimilarityPercent: 85,
          highestBand: 'RED_80_PLUS',
          matches: [
            {
              comparedQuestionId: 'bank-99',
              title: 'Câu ngân hàng gốc',
              content: 'Nội dung câu ngân hàng gốc để đối chiếu 2 cột.',
              difficulty: 'medium',
              bloomLevel: 'Apply',
              bankCurationStatus: 'BANK_READY',
              isFromExistingBank: true,
              sourceSetCodes: [],
              similarityScore: 0.85,
              similarityPercent: 85,
              band: 'RED_80_PLUS',
            },
          ],
        },
      ],
    })
    vi.mocked(service.decideBankCuration).mockResolvedValue({
      courseId: 'course',
      decision: 'CURATED_INTO_BANK',
      processedCount: 1,
      questionIds: ['cand-1'],
      curatedAt: '2026-11-24T00:00:00Z',
    })

    mount(`${base}?view=curation`)
    expect(await screen.findByText('Câu tạo tay trùng cao')).toBeTruthy()
    expect(screen.getByText('Câu ngân hàng gốc')).toBeTruthy()
    expect(screen.getByText('Đề DE-01')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Nạp vào kho' }))
    const confirmDialog = await screen.findByRole('dialog', {
      name: 'Xác nhận nạp câu hỏi vào ngân hàng',
    })
    fireEvent.click(within(confirmDialog).getByRole('button', { name: 'Nạp vào kho' }))
    await waitFor(() =>
      expect(service.decideBankCuration).toHaveBeenCalledWith('course', {
        questionIds: ['cand-1'],
        decision: 'CURATED_INTO_BANK',
        notes: undefined,
      }),
    )
  })

  it('M3-5: omits redundant PENDING_CURATION chip on manual question inside ExamPaperReviewDrawer', async () => {
    stored[0].questions[0].bankCurationStatus = 'PENDING_CURATION'
    mount()
    fireEvent.click(await screen.findByRole('button', { name: 'Xem bộ đề DE-01' }))
    expect(await screen.findByRole('dialog', { name: 'Xem và duyệt bộ đề' })).toBeInTheDocument()
    expect(screen.queryByText('Câu tạo tay · Chờ lọc kho')).toBeNull()
  })

  it('disables Gỡ when lecturer has an active rejected set and shows needsRevision in ExamAssignmentEditDialog', async () => {
    vi.mocked(service.list).mockResolvedValue([
      {
        ...preparation,
        assignments: [
          {
            ...preparation.assignments[0],
            draft: 0,
            pending: 0,
            needsRevision: 2,
            rejected: 0,
            approved: 0,
            handedOver: 0,
          },
          {
            id: 'assignment-rejected-only',
            lecturerId: 'lecturer-rejected',
            lecturerName: 'Lê Cường',
            structureId: 'structure',
            setCount: 1,
            deadline: '2099-12-30T12:00:00Z',
            notes: '',
            assignedAt: '2026-11-21T00:00:00Z',
            blueprint,
            draft: 0,
            pending: 0,
            needsRevision: 0,
            rejected: 1,
            approved: 0,
            handedOver: 0,
          },
        ],
      },
    ])

    mount(`${base}/session?tab=assignments`)
    expect(await screen.findByRole('button', { name: 'Gỡ phân công Lê Cường' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Gỡ phân công Nguyễn An' })).toBeDisabled()

    fireEvent.click(screen.getByRole('button', { name: 'Sửa phân công Nguyễn An' }))
    const editDialog = await screen.findByRole('dialog', { name: 'Chỉnh sửa phân công soạn đề' })
    expect(within(editDialog).getByText(/2 cần sửa/)).toBeTruthy()
  })

  it('replaces the footer button DOM node when switching ExamBlueprintDialog to edit mode without auto-submitting', async () => {
    const onSavedAndAssign = vi.fn()
    render(
      <ExamBlueprintDialog
        sessionId="session"
        current={blueprint}
        clos={clos}
        locked={false}
        hasActivePapers
        onClose={vi.fn()}
        onSaved={vi.fn()}
        onSavedAndAssign={onSavedAndAssign}
      />,
    )

    const startEditButton = screen.getByRole('button', { name: 'Tạo phiên bản mới' })
    fireEvent.click(startEditButton)

    const saveButton = await screen.findByRole('button', { name: 'Lưu cấu trúc' })
    expect(saveButton).not.toBe(startEditButton)
    expect(saveButton.getAttribute('type')).toBe('submit')
    expect(service.configure).not.toHaveBeenCalled()
    expect(onSavedAndAssign).not.toHaveBeenCalled()
  })

  it('allows assigning multiple lecturers to the course offering directly inside ExamAssignmentDialog', async () => {
    vi.mocked(lecturerAssignmentService.assignments)
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        {
          lecturerId: 'teacher-a',
          fullName: 'Teacher A',
          email: 'a@test.local',
          isActive: true,
          semesterId: 'term',
          semesterCode: 'FA26',
          courseOfferingId: 'offering',
        },
        {
          lecturerId: 'teacher-b',
          fullName: 'Teacher B',
          email: 'b@test.local',
          isActive: true,
          semesterId: 'term',
          semesterCode: 'FA26',
          courseOfferingId: 'offering',
        },
      ])
    vi.mocked(lecturerAssignmentService.search).mockResolvedValue([
      { id: 'teacher-a', fullName: 'Teacher A', email: 'a@test.local' },
      { id: 'teacher-b', fullName: 'Teacher B', email: 'b@test.local' },
    ])
    vi.mocked(lecturerAssignmentService.sync).mockResolvedValue({
      courseOfferingId: 'offering',
      assignedCount: 2,
      disabledCount: 0,
      lecturers: [],
    })

    render(
      <ExamAssignmentDialog
        preparation={preparation}
        offeringId="offering"
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />,
    )

    fireEvent.click(await screen.findByRole('button', { name: /Thêm giảng viên vào môn/i }))
    const quickDialog = await screen.findByRole('dialog', {
      name: 'Phân công giảng viên vào môn học',
    })
    fireEvent.click(within(quickDialog).getByRole('button', { name: 'Chọn tất cả' }))
    fireEvent.click(within(quickDialog).getByRole('button', { name: 'Phân công 2 giảng viên' }))

    await waitFor(() =>
      expect(lecturerAssignmentService.sync).toHaveBeenCalledWith('offering', [
        'teacher-a',
        'teacher-b',
      ]),
    )
    expect(await screen.findByRole('checkbox', { name: /Teacher A/ })).toBeTruthy()
    expect(screen.getByRole('checkbox', { name: /Teacher B/ })).toBeTruthy()
  })

  it('EditAssignmentDialog enforces maxSets <= 30 with Vietnamese error message', async () => {
    const prep = preparation
    const assignment: ExamAuthoringAssignment = {
      id: 'assign-max-30',
      lecturerId: 'lec-1',
      lecturerName: 'GV A',
      structureId: prep.examStructureId!,
      setCount: 2,
      deadline: '2099-12-30T12:00:00Z',
      notes: '',
      assignedAt: '2026-10-01T08:00:00Z',
      blueprint,
      draft: 0,
      pending: 0,
      needsRevision: 0,
      approved: 0,
      rejected: 0,
      handedOver: 0,
    }
    render(
      <ExamAssignmentEditDialog
        preparation={prep}
        assignment={assignment}
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />,
    )

    const input = screen.getByRole('spinbutton', { name: /Số bộ đề được giao/i })
    fireEvent.change(input, { target: { value: '31' } })
    fireEvent.submit(input.closest('form')!)

    expect(await screen.findByText('Nhập số bộ đề là số nguyên từ 1 đến 30.')).toBeInTheDocument()
    expect(service.updateAssignment).not.toHaveBeenCalled()
  })
})
