import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ExamPaperAuthoringDialog } from '../ExamPaperAuthoringDialog'
import { ExamPaperReviewDrawer } from '../ExamPaperReviewDrawer'
import { PaperBankDialog } from '../PaperBankDialog'
import { PaperBankPromotionDialog } from '../PaperBankPromotionDialog'
import { PaperSimilarityPanel } from '../PaperSimilarityPanel'
import { similarityTone } from '@/lib/examPreparation'
import { ExamAuthoringDetailPage } from '@/pages/lecturer/ExamAuthoringDetailPage'
import { emptyQuestion, initialSlots, paperReady, placementPlan, questionErrors } from '@/lib/examPaperAuthoring'
import { questionService } from '@/services/question.service'
import { examPreparationService as service } from '@/services/examPreparation.service'
import { courseQuestionTypeService } from '@/services/courseQuestionType.service'
import { officialBlueprintService } from '@/services/officialBlueprint.service'
import { useExamPreparationDetail } from '@/hooks/useExamPreparationDetail'
import type { CourseClo } from '@/types/courseClo.types'
import type {
  ExamAuthoringAssignment,
  ExamBlueprint,
  ExamPaper,
  ExamPreparation,
  PaperQuestion,
} from '@/types/examPreparation.types'
import type { QuestionDetail, QuestionDifficulty, QuestionSummary } from '@/types/rubric.types'
import type { OfficialBlueprintDto } from '@/types/mf04V3.types'
vi.mock('@/services/examPreparation.service', () => ({
  examPreparationService: {
    createPaper: vi.fn(),
    savePaper: vi.fn(),
    archiveDraftPaper: vi.fn(),
    createQuestion: vi.fn(),
    submitAssignment: vi.fn(),
    duplicates: vi.fn(),
    availableQuestions: vi.fn(),
    history: vi.fn(),
  },
}))
vi.mock('@/services/question.service', () => ({
  questionService: {
    getQuestions: vi.fn(),
    getQuestionById: vi.fn(),
    generateFromClo: vi.fn(),
    updateDraft: vi.fn(),
    uploadQuestionImage: vi.fn(),
  },
}))
vi.mock('@/services/officialBlueprint.service', () => ({
  officialBlueprintService: {
    getVersion: vi.fn(),
  },
}))
vi.mock('@/services/courseQuestionType.service', () => ({
  courseQuestionTypeService: {
    list: vi.fn(),
  },
}))
vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ user: { id: 'teacher', role: 'Instructor', fullName: 'Giảng viên' } }),
}))
vi.mock('@/hooks/useExamPreparationDetail', () => ({ useExamPreparationDetail: vi.fn() }))
const answer = 'A'
const clos: CourseClo[] = [
  {
    id: 'clo',
    courseId: 'course',
    cloCode: 'CLO1',
    description: 'Vận dụng kiến thức',
    bloomLevel: 'Apply',
    orderIndex: 1,
    isActive: true,
    createdAt: '2026-01-01',
  },
]
const blueprint: ExamBlueprint = {
  id: 'structure',
  name: 'Cấu trúc',
  totalQuestions: 2,
  durationMinutes: 30,
  easyCount: 1,
  mediumCount: 1,
  hardCount: 0,
  cloIds: ['clo'],
}
const assignment: ExamAuthoringAssignment = {
  id: 'assignment',
  lecturerId: 'teacher',
  lecturerName: 'Giảng viên',
  structureId: 'structure',
  setCount: 2,
  deadline: '2099-12-31T10:00:00Z',
  notes: '',
  assignedAt: '2026-11-01',
  blueprint,
  draft: 2,
  pending: 0,
  needsRevision: 0,
  rejected: 0,
  approved: 0,
  handedOver: 0,
}
const preparation: ExamPreparation = {
  id: 'prep',
  sessionId: 'session',
  title: 'Kỳ thi',
  courseId: 'course',
  courseCode: 'PRN231',
  semesterId: 'semester',
  semesterCode: 'FA26',
  examStructureId: 'structure',
  status: 'IN_PROGRESS',
  requiredSetCount: 2,
  approvedSetCount: 0,
  handedOverSetCount: 0,
  deadline: '2099-12-31T10:00:00Z',
  notes: '',
  requestedAt: '2026-11-01',
  handedOverAt: null,
  assignments: [assignment],
}
function item(id: string, difficulty: QuestionDifficulty = 'easy', bank = false): PaperQuestion {
  return {
    questionId: id,
    sourceQuestionId: 'source-' + id,
    orderIndex: 1,
    title: 'Câu ' + id,
    content: 'Nội dung câu ' + id,
    sampleAnswer: answer,
    cloId: 'clo',
    bloomLevel: 'Apply',
    difficulty,
    source: 'manual',
    isBankQuestion: bank,
    imageUrl: null,
    imageDescription: null,
    rubricName: 'Rubric ' + id,
    totalMaxScore: 10,
    criteria: [
      {
        name: 'Giải thích',
        description: 'Đầy đủ',
        maxScore: 6,
        weight: 0.6,
        bloomLevel: 'Apply',
        orderIndex: 1,
      },
      {
        name: 'Ví dụ',
        description: 'Chính xác',
        maxScore: 4,
        weight: 0.4,
        bloomLevel: 'Apply',
        orderIndex: 2,
      },
    ],
  }
}
function paper(id = 'paper', questions = [item('one'), item('two', 'medium')]): ExamPaper {
  return {
    id,
    assignmentId: 'assignment',
    structureId: 'structure',
    courseId: 'course',
    sessionId: 'session',
    createdBy: 'teacher',
    setCode: 'DE-' + id,
    status: 'DRAFT',
    reviewNotes: null,
    submittedAt: null,
    approvedAt: null,
    handedOverAt: null,
    generatedAt: '2026-11-01',
    isActive: true,
    questions,
  }
}
function detail(id: string, difficulty: QuestionDifficulty = 'easy'): QuestionDetail {
  return {
    id,
    courseId: 'course',
    courseCode: 'PRN231',
    rubricId: 'rubric',
    title: 'Ngân hàng ' + id,
    content: 'Nội dung ngân hàng ' + id,
    sampleAnswer: answer,
    keyPoints: [],
    difficulty,
    bloomLevel: 'Apply',
    source: 'manual',
    approvalStatus: 'APPROVED',
    submittedBy: 'other',
    submittedByName: 'Khác',
    approvedBy: 'head',
    approvedByName: 'Trưởng bộ môn',
    reviewNotes: null,
    isActive: true,
    createdAt: '2026-11-01',
    cloId: 'clo',
    rubric: {
      id: 'rubric',
      name: 'Rubric ' + id,
      totalMaxScore: 10,
      description: null,
      criteria: [
        {
          id: 'r1',
          criterionName: 'Giải thích',
          description: '',
          maxScore: 6,
          weight: 0.6,
          bloomLevel: 'Apply',
          orderIndex: 1,
        },
        {
          id: 'r2',
          criterionName: 'Ví dụ',
          description: '',
          maxScore: 4,
          weight: 0.4,
          bloomLevel: 'Apply',
          orderIndex: 2,
        },
      ],
    },
  }
}
function summary(id: string, difficulty: QuestionDifficulty = 'easy'): QuestionSummary {
  return { ...detail(id, difficulty), totalRubricScore: 10 }
}
const onClose = vi.fn(),
  onSaved = vi.fn()
function mount(p?: ExamPaper) {
  render(
    <ExamPaperAuthoringDialog
      preparation={preparation}
      assignment={assignment}
      blueprint={blueprint}
      clos={clos}
      paper={p}
      onClose={onClose}
      onSaved={onSaved}
    />,
  )
}
beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(service.availableQuestions).mockResolvedValue(
    ['bank1', 'bank2', 'medium', 'hard', 'outside'].map((id) => ({
      questionId: id,
      sourceQuestionId: id,
      usedCount: 0,
      maxUses: 1,
      remainingUses: 1,
      canSelect: true,
      disabledReason: null,
    })),
  )
  vi.mocked(service.createPaper).mockResolvedValue(paper())
  vi.mocked(service.createQuestion).mockResolvedValue({ questionId: 'created' })
  vi.mocked(service.savePaper).mockResolvedValue({})
  vi.mocked(service.submitAssignment).mockResolvedValue({ submittedCount: 2 })
  vi.mocked(service.history).mockResolvedValue([])
  vi.mocked(officialBlueprintService.getVersion).mockRejectedValue(new Error('legacy-no-v3'))
  vi.mocked(courseQuestionTypeService.list).mockResolvedValue([])
  vi.mocked(questionService.getQuestions).mockResolvedValue({
    items: [
      summary('bank1'),
      summary('bank2'),
      summary('medium', 'medium'),
      summary('hard', 'hard'),
      { ...summary('outside'), cloId: 'outside' },
    ],
    totalCount: 5,
    pageNumber: 1,
    pageSize: 100,
    totalPages: 1,
  })
  vi.mocked(questionService.getQuestionById).mockImplementation(async (id) =>
    detail(id, id === 'medium' ? 'medium' : 'easy'),
  )
})
afterEach(cleanup)
describe('Soạn bộ đề với các tab cố định', () => {
  it('orders tabs by difficulty and permits multiple questions on the same CLO', () => {
    const p = paper()
    expect(paperReady(p, blueprint, clos)).toBe(true)
    expect(initialSlots(blueprint, clos, p).map((s) => s.difficulty)).toEqual(['easy', 'medium'])
    mount()
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(
      expect.arrayContaining([
        expect.stringContaining('Dễ'),
        expect.stringContaining('Trung bình'),
      ]),
    )
    expect(screen.queryByRole('button', { name: 'Độ khó' })).toBeNull()
  })
  it('validates each rubric criterion and reports errors beside fields after blur', () => {
    mount()
    fireEvent.change(screen.getByLabelText('Tiêu đề'), { target: { value: 'Câu hỏi hợp lệ' } })
    fireEvent.change(screen.getByLabelText('Nội dung câu hỏi'), {
      target: { value: 'Giải thích kiến trúc phần mềm' },
    })
    fireEvent.change(screen.getByLabelText('Đáp án mẫu'), { target: { value: answer } })
    fireEvent.click(screen.getByRole('button', { name: 'Barem' }))
    const rubric = screen.getByLabelText('Tên rubric')
    fireEvent.blur(rubric)
    expect(screen.getByText('Vui lòng nhập tên rubric.')).toBeTruthy()
    const name = screen.getByLabelText('Tiêu chí 1')
    fireEvent.blur(name)
    expect(screen.getByText('Nhập tên tiêu chí.')).toBeTruthy()
    const score = screen.getAllByLabelText('Điểm')[0]
    fireEvent.change(score, { target: { value: '11' } })
    fireEvent.blur(score)
    expect(screen.getByText('Điểm phải từ 0.01 đến 10.')).toBeTruthy()
    expect(screen.getByText('Tổng điểm các tiêu chí phải bằng chính xác 10.0.')).toBeTruthy()
    expect(score).toHaveAttribute('aria-invalid', 'true')
    const draft = initialSlots(blueprint, clos)[0].question
    const errors = questionErrors(draft, clos)
    expect(errors['criterion-0-name']).toBe('Nhập tên tiêu chí.')
  })
  it('accepts rubric criterion score down to 0.01 when total equals 10.0 and rejects 0', () => {
    const draft = initialSlots(blueprint, clos)[0].question
    draft.title = 'Câu hỏi Rubric 0.01'
    draft.content = 'Trình bày chi tiết nguyên lý thiết kế sạch.'
    draft.sampleAnswer = answer
    draft.rubric = {
      name: 'Rubric chuẩn',
      totalMaxScore: 10,
      criteria: [
        {
          criterionName: 'Ý nhỏ',
          description: 'Đạt ngưỡng 0.01',
          bloomLevel: 'Apply',
          maxScore: 0.01,
          weight: 0.001,
        },
        {
          criterionName: 'Ý chính',
          description: 'Phần còn lại',
          bloomLevel: 'Apply',
          maxScore: 9.99,
          weight: 0.999,
        },
      ],
    }

    const validErrors = questionErrors(draft, clos)
    expect(validErrors['criterion-0-score']).toBeUndefined()
    expect(validErrors['criterion-1-score']).toBeUndefined()
    expect(validErrors.rubricTotal).toBeUndefined()

    draft.rubric.criteria[0].maxScore = 0
    const zeroErrors = questionErrors(draft, clos)
    expect(zeroErrors['criterion-0-score']).toBe('Điểm phải từ 0.01 đến 10.')
  })
  it('preserves typed content when switching tabs and keeps two-step rubric state', () => {
    mount()
    fireEvent.change(screen.getByLabelText('Tiêu đề'), {
      target: { value: 'Câu thủ công đang soạn' },
    })
    fireEvent.click(screen.getByRole('tab', { name: /Câu 2/ }))
    expect(screen.getByLabelText('Tiêu đề')).toHaveValue('')
    fireEvent.click(screen.getByRole('tab', { name: /Câu 1/ }))
    expect(screen.getByLabelText('Tiêu đề')).toHaveValue('Câu thủ công đang soạn')
    fireEvent.click(screen.getByRole('button', { name: 'Barem' }))
    expect(screen.getByText('Vui lòng nhập nội dung câu hỏi.')).toBeTruthy()
    expect(screen.queryByLabelText('Tên rubric')).toBeNull()
    fireEvent.change(screen.getByLabelText('Nội dung câu hỏi'), {
      target: { value: 'Giải thích kiến trúc phần mềm' },
    })
    fireEvent.change(screen.getByLabelText('Đáp án mẫu'), { target: { value: answer } })
    fireEvent.click(screen.getByRole('button', { name: 'Barem' }))
    expect(screen.getByLabelText('Tên rubric')).toBeTruthy()
    fireEvent.click(screen.getAllByRole('button', { name: /^Nội dung$/ }).at(-1)!)
    expect(screen.getByLabelText('Tiêu đề')).toHaveValue('Câu thủ công đang soạn')
  })
  it('opens saved bank questions as read-only including the rubric', () => {
    mount(paper('bank', [item('one', 'easy', true)]))
    expect(screen.getByLabelText('Mã bộ đề nội bộ')).toHaveTextContent('DE-bank')
    expect(screen.queryByRole('textbox', { name: /Mã bộ đề|Mã đề/ })).toBeNull()
    expect(screen.getByLabelText('Tiêu đề')).toHaveAttribute('readonly')
    expect(screen.getByLabelText('Nội dung câu hỏi')).toHaveAttribute('readonly')
    fireEvent.click(screen.getByRole('button', { name: 'Barem rubric' }))
    expect(screen.getByLabelText('Tên rubric')).toHaveAttribute('readonly')
    expect(screen.queryByRole('button', { name: 'Thêm tiêu chí' })).toBeNull()
  })
  it('keeps ineligible bank questions visible and lets a full difficulty be selected for replacement', async () => {
    const apply = vi.fn()
    render(
      <PaperBankDialog
        courseId="course"
        blueprint={blueprint}
        clos={clos}
        slots={initialSlots(blueprint, clos, paper())}
        onClose={onClose}
        onApply={apply}
      />,
    )
    const first = await screen.findByRole('checkbox', { name: 'Chọn Ngân hàng bank1' })
    expect(first).not.toBeDisabled()
    expect(screen.getByRole('checkbox', { name: 'Chọn Ngân hàng hard' })).toBeDisabled()
    expect(screen.getByRole('checkbox', { name: 'Chọn Ngân hàng outside' })).toBeDisabled()
    fireEvent.click(first)
    expect(screen.getByRole('checkbox', { name: 'Chọn Ngân hàng bank2' })).toBeDisabled()
    fireEvent.click(first)
    expect(screen.getByRole('checkbox', { name: 'Chọn Ngân hàng bank2' })).not.toBeDisabled()
  })
  it('asks before replacing manual content and does not mutate it when canceled', async () => {
    mount(paper())
    fireEvent.click(screen.getByRole('button', { name: 'Ngân hàng câu hỏi' }))
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Chọn Ngân hàng bank1' }))
    fireEvent.click(screen.getByRole('button', { name: 'Đưa vào đề' }))
    const confirmation = await screen.findByRole('dialog', { name: 'Xác nhận thay câu hỏi' })
    expect(service.availableQuestions).toHaveBeenCalledWith(blueprint.id, 'session', undefined, paper().id)
    expect(within(confirmation).getByText('Sẽ thay: Câu one')).toBeTruthy()
    fireEvent.click(within(confirmation).getByRole('button', { name: 'Giữ câu hiện tại' }))
    expect(screen.getByLabelText('Tiêu đề')).toHaveValue('Câu one')
  })
  it('keeps exhausted bank questions visible but disabled with their usage count', async () => {
    vi.mocked(service.availableQuestions).mockResolvedValue([
      {
        questionId: 'bank1',
        sourceQuestionId: 'bank1',
        usedCount: 3,
        maxUses: 3,
        remainingUses: 0,
        canSelect: false,
        disabledReason: 'Đã dùng 3/3 đề trong kỳ thi.',
      },
      {
        questionId: 'bank2',
        sourceQuestionId: 'bank2',
        usedCount: 1,
        maxUses: 3,
        remainingUses: 2,
        canSelect: true,
        disabledReason: null,
      },
    ])
    render(
      <PaperBankDialog
        courseId="course"
        sessionId="session"
        blueprint={blueprint}
        clos={clos}
        slots={initialSlots(blueprint, clos)}
        onClose={onClose}
        onApply={vi.fn()}
      />,
    )
    expect(await screen.findByRole('checkbox', { name: 'Chọn Ngân hàng bank1' })).toBeDisabled()
    expect(screen.getByText('Đã dùng 3/3 đề trong kỳ thi.')).toBeTruthy()
    expect(screen.getByRole('checkbox', { name: 'Chọn Ngân hàng bank2' })).not.toBeDisabled()
  })
  it('applies multiple bank questions to matching slots with the same CLO and saves their source IDs', async () => {
    mount()
    expect(screen.queryByRole('textbox', { name: 'Mã đề' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Ngân hàng câu hỏi' }))
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Chọn Ngân hàng bank1' }))
    fireEvent.click(screen.getByRole('checkbox', { name: 'Chọn Ngân hàng medium' }))
    fireEvent.click(screen.getByRole('button', { name: 'Đưa vào đề' }))
    await waitFor(() => expect(screen.getByLabelText('Tiêu đề')).toHaveValue('Ngân hàng bank1'))
    expect(screen.getByLabelText('Tiêu đề')).toHaveAttribute('readonly')
    fireEvent.click(screen.getByRole('button', { name: 'Lưu bản nháp' }))
    await waitFor(() =>
      expect(service.savePaper).toHaveBeenCalledWith('paper', ['bank1', 'medium']),
    )
    expect(service.createPaper).toHaveBeenCalledWith(
      expect.objectContaining({ setCode: '', courseId: 'course', sessionId: 'session' }),
    )
    expect(service.createQuestion).not.toHaveBeenCalled()
    expect(onClose).toHaveBeenCalledOnce()
  })
  it('shows the server-generated internal code after draft creation and retries without creating another paper', async () => {
    vi.mocked(service.savePaper).mockRejectedValueOnce(new Error('Không lưu được câu hỏi'))
    mount()
    expect(screen.getByLabelText('Mã bộ đề nội bộ')).toHaveTextContent(
      'Hệ thống cấp mã khi lưu bản nháp',
    )
    expect(screen.queryByRole('textbox', { name: /Mã bộ đề|Mã đề/ })).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Lưu bản nháp' }))
    await waitFor(() =>
      expect(screen.getByLabelText('Mã bộ đề nội bộ')).toHaveTextContent('DE-paper'),
    )
    expect(service.createPaper).toHaveBeenCalledWith(expect.objectContaining({ setCode: '' }))

    fireEvent.click(screen.getByRole('button', { name: 'Lưu bản nháp' }))
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce())
    expect(service.createPaper).toHaveBeenCalledOnce()
    expect(service.savePaper).toHaveBeenCalledTimes(2)
  })
  it('generates only empty slots and preserves the manual question', async () => {
    const ai = detail('generated', 'medium')
    vi.mocked(questionService.generateFromClo).mockResolvedValue({
      courseId: 'course',
      courseCode: 'PRN231',
      source: 'flm_api',
      generatedCount: 1,
      questions: [
        {
          tempId: 'ai',
          cloCode: 'CLO1',
          title: ai.title,
          content: ai.content,
          modelAnswer: answer,
          keyPoints: [],
          difficulty: 'medium',
          bloomLevel: 'Apply',
          source: 'flm_api',
          usageScope: 'exam',
          hasFollowUp: false,
          followUpPrompt: null,
          rubric: {
            name: 'Rubric AI',
            totalMaxScore: 10,
            criteria: ai.rubric.criteria.map((c) => ({
              ...c,
              description: '',
              bloomLevel: 'Apply',
            })),
          },
        },
      ],
    })
    mount(paper('partial', [item('manual')]))
    fireEvent.click(screen.getByRole('button', { name: 'Tạo bằng AI (1)' }))
    fireEvent.click(screen.getByRole('button', { name: 'Tạo 1 câu hỏi' }))
    await waitFor(() =>
      expect(questionService.generateFromClo).toHaveBeenCalledWith(
        expect.objectContaining({
          numberOfQuestions: 1,
          usageScope: 'exam',
          difficultyDistribution: { easy: 0, medium: 1, hard: 0 },
        }),
      ),
    )
    await waitFor(() => expect(screen.getByLabelText('Tiêu đề')).toHaveValue('Ngân hàng generated'))
    expect(screen.getByLabelText('Tiêu đề')).not.toHaveAttribute('readonly')
    fireEvent.click(screen.getByRole('tab', { name: /Câu 1/ }))
    expect(screen.getByLabelText('Tiêu đề')).toHaveValue('Câu manual')
  })
  it('does not close or discard the form if saving fails', async () => {
    vi.mocked(service.savePaper).mockRejectedValueOnce(new Error('Không thể lưu'))
    mount(paper())
    fireEvent.click(screen.getByRole('button', { name: 'Lưu bản nháp' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Không thể lưu')
    expect(onClose).not.toHaveBeenCalled()
    expect(screen.getByLabelText('Tiêu đề')).toHaveValue('Câu one')
  })
  it('warns before discarding unsaved edits', () => {
    mount()
    fireEvent.change(screen.getByLabelText('Tiêu đề'), { target: { value: 'Chưa lưu' } })
    fireEvent.click(screen.getByRole('button', { name: 'Hủy' }))
    expect(screen.getByRole('dialog', { name: 'Bỏ thay đổi chưa lưu?' })).toBeTruthy()
    expect(onClose).not.toHaveBeenCalled()
  })
  it.each([true, false])('limits draft selection and blocks expired assignments (expired=%s)', async (expired) => {
    const refresh = vi.fn()
    vi.mocked(useExamPreparationDetail).mockReturnValue({
      data: {
        preparation: { ...preparation, assignments: [{ ...assignment, deadline: expired ? '2020-01-01' : assignment.deadline }] },
        session: { id: 'session', status: 'scheduled' },
        course: { id: 'course', name: 'Môn học' },
        papers: [paper('one'), paper('two'), paper('three')],
        clos,
      } as NonNullable<ReturnType<typeof useExamPreparationDetail>['data']>,
      loading: false,
      error: undefined,
      refresh,
      updatePaper: vi.fn(),
    })
    vi.mocked(service.submitAssignment).mockResolvedValue({ submittedCount: 2 })
    render(
      <MemoryRouter initialEntries={['/session/assignment']}>
        <Routes>
          <Route path="/:sessionId/:assignmentId" element={<ExamAuthoringDetailPage />} />
        </Routes>
      </MemoryRouter>,
    )
    fireEvent.click(screen.getByRole('tab', { name: /Bản nháp/ }))
    if (expired) {
      expect(screen.queryByRole('checkbox')).toBeNull()
      expect(screen.getByRole('button', { name: /Gửi duyệt/ })).toBeDisabled()
      return
    }
    expect(screen.getByText('+1 dự phòng')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('checkbox', { name: 'Chọn bộ đề DE-one' }))
    fireEvent.click(screen.getByRole('checkbox', { name: 'Chọn bộ đề DE-two' }))
    expect(screen.getByRole('checkbox', { name: 'Chọn bộ đề DE-three' })).toBeDisabled()
    expect(screen.queryByRole('button', { name: 'Chọn tất cả' })).toBeNull()
  })

  it('selects only complete drafts in the draft tab and submits the chosen batch', async () => {
    const refresh = vi.fn()
    vi.mocked(useExamPreparationDetail).mockReturnValue({
      data: {
        preparation,
        session: { id: 'session', status: 'scheduled' },
        course: { id: 'course', name: 'Môn học' },
        papers: [paper('one'), paper('two'), paper('partial', [item('partial')])],
        clos,
      } as NonNullable<ReturnType<typeof useExamPreparationDetail>['data']>,
      loading: false,
      error: undefined,
      refresh,
      updatePaper: vi.fn(),
    })
    vi.mocked(service.submitAssignment).mockResolvedValue({ submittedCount: 2 })
    render(
      <MemoryRouter initialEntries={['/session/assignment']}>
        <Routes>
          <Route path="/:sessionId/:assignmentId" element={<ExamAuthoringDetailPage />} />
        </Routes>
      </MemoryRouter>,
    )
    expect(screen.queryByRole('checkbox')).toBeNull()
    fireEvent.click(screen.getByRole('tab', { name: /Bản nháp/ }))
    expect(screen.getByRole('checkbox', { name: 'Chọn bộ đề DE-partial' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Gửi duyệt (0)' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'Chọn tất cả' }))
    expect(screen.getByRole('checkbox', { name: 'Chọn bộ đề DE-one' })).toBeChecked()
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Gửi duyệt (2)' })).not.toBeDisabled(),
    )
    fireEvent.click(screen.getByRole('button', { name: 'Gửi duyệt (2)' }))
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận gửi' }))
    await waitFor(() =>
      expect(service.submitAssignment).toHaveBeenCalledWith('assignment', ['one', 'two']),
    )
    await waitFor(() => expect(refresh).toHaveBeenCalled())
  })
  it('only enables batch submission when complete drafts plus submitted papers meet the assigned count', () => {
    const data = {
      preparation,
      session: { id: 'session', status: 'scheduled' },
      course: { id: 'course', name: 'Môn học' },
      papers: [paper('one'), paper('two', [item('partial')])],
      clos,
    }
    vi.mocked(useExamPreparationDetail).mockReturnValue({
      data: data as NonNullable<ReturnType<typeof useExamPreparationDetail>['data']>,
      loading: false,
      error: undefined,
      refresh: vi.fn(),
      updatePaper: vi.fn(),
    })
    render(
      <MemoryRouter initialEntries={['/session/assignment']}>
        <Routes>
          <Route path="/:sessionId/:assignmentId" element={<ExamAuthoringDetailPage />} />
        </Routes>
      </MemoryRouter>,
    )
    expect(screen.getByRole('button', { name: 'Gửi duyệt (1)' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Tạo bộ đề' })).not.toBeDisabled()
  })

  it('shows anonymous yellow pending warning in PaperBankDialog without leaking author or set code', async () => {
    vi.mocked(service.availableQuestions).mockResolvedValue([
      {
        questionId: 'bank1',
        sourceQuestionId: 'bank1',
        usedCount: 1,
        maxUses: 2,
        remainingUses: 1,
        canSelect: true,
        disabledReason: null,
        isYellowPendingByOtherLecturer: true,
        yellowWarningLabel: 'Đã có người chọn, đang chờ duyệt',
        yellowThresholdPercent: 70,
      },
    ])
    render(
      <PaperBankDialog
        courseId="course"
        sessionId="session"
        blueprint={blueprint}
        clos={clos}
        slots={[]}
        onClose={vi.fn()}
        onApply={vi.fn()}
      />,
    )
    expect(await screen.findByText('Đã có người chọn, đang chờ duyệt')).toBeTruthy()
    expect(screen.queryByText(/DE-/)).toBeNull()
  })

  it('marks newly created manual paper question as isPaperPrivate=true inside ExamPaperAuthoringDialog', async () => {
    const onSavedLocal = vi.fn()
    vi.mocked(service.createQuestion).mockResolvedValue({ questionId: 'created-priv' })
    render(
      <ExamPaperAuthoringDialog
        preparation={preparation}
        assignment={assignment}
        blueprint={blueprint}
        clos={clos}
        paper={paper('p-edit', [item('one')])}
        onClose={vi.fn()}
        onSaved={onSavedLocal}
      />,
    )
    fireEvent.click(screen.getByRole('tab', { name: /Câu 2/ }))
    fireEvent.change(screen.getByLabelText('Tiêu đề'), { target: { value: 'Câu tạo tay riêng' } })
    fireEvent.change(screen.getByLabelText('Nội dung câu hỏi'), {
      target: { value: 'Trình bày cơ chế khóa lạc quan và kiểm soát đồng thời trong PostgreSQL.' },
    })
    fireEvent.change(screen.getByLabelText('Đáp án mẫu'), { target: { value: answer } })
    fireEvent.click(screen.getByRole('button', { name: 'Barem' }))
    fireEvent.change(screen.getByLabelText('Tên rubric'), { target: { value: 'Rubric riêng' } })
    fireEvent.change(screen.getByLabelText('Tiêu chí 1'), { target: { value: 'Khái niệm' } })
    fireEvent.change(screen.getByLabelText('Tiêu chí 2'), { target: { value: 'Ví dụ' } })
    const scoreInputs = screen.getAllByLabelText('Điểm')
    fireEvent.change(scoreInputs[0], { target: { value: '5' } })
    fireEvent.change(scoreInputs[1], { target: { value: '5' } })
    fireEvent.click(screen.getByRole('button', { name: 'Lưu bản nháp' }))
    await waitFor(() =>
      expect(service.createQuestion).toHaveBeenCalledWith(
        expect.objectContaining({ isPaperPrivate: true }),
      ),
    )
  })

  it('hides archived sample papers and archives draft paper with confirmation in ExamAuthoringDetailPage', async () => {
    const refresh = vi.fn()
    const samplePaper: ExamPaper = {
      ...paper('sample-1', [item('s-one')]),
      assignmentId: null,
      setCode: 'MAU-PRN231',
      isSampleSet: true,
    }
    vi.mocked(service.archiveDraftPaper).mockResolvedValue({ archived: true })
    vi.mocked(useExamPreparationDetail).mockReturnValue({
      data: {
        preparation,
        session: { id: 'session', status: 'scheduled' },
        course: { id: 'course', name: 'Môn học' },
        papers: [samplePaper, paper('one')],
        clos,
      } as NonNullable<ReturnType<typeof useExamPreparationDetail>['data']>,
      loading: false,
      error: undefined,
      refresh,
      updatePaper: vi.fn(),
    })
    render(
      <MemoryRouter initialEntries={['/session/assignment']}>
        <Routes>
          <Route path="/:sessionId/:assignmentId" element={<ExamAuthoringDetailPage />} />
        </Routes>
      </MemoryRouter>,
    )
    expect(screen.queryByRole('button', { name: 'Xem bộ đề MAU-PRN231' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Xem đề mẫu tham khảo' })).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Xóa nháp' }))
    const dialog = await screen.findByRole('dialog', { name: 'Xóa bản nháp bộ đề' })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Xác nhận xóa nháp' }))
    await waitFor(() => expect(service.archiveDraftPaper).toHaveBeenCalledWith('one'))
    await waitFor(() => expect(refresh).toHaveBeenCalled())
  })

  it('passes bankReadyOnly=true and filters PaperBankDialog items to availableQuestions before pagination when sessionId is set', async () => {
    vi.mocked(service.availableQuestions).mockResolvedValue([
      {
        questionId: 'bank1',
        sourceQuestionId: 'bank1',
        usedCount: 0,
        maxUses: 2,
        remainingUses: 2,
        canSelect: true,
        disabledReason: null,
      },
    ])

    render(
      <PaperBankDialog
        courseId="course"
        sessionId="session"
        blueprint={blueprint}
        clos={clos}
        slots={initialSlots(blueprint, clos)}
        onClose={vi.fn()}
        onApply={vi.fn()}
      />,
    )

    expect(await screen.findByRole('checkbox', { name: 'Chọn Ngân hàng bank1' })).toBeInTheDocument()
    expect(questionService.getQuestions).toHaveBeenCalledWith(
      expect.objectContaining({
        courseId: 'course',
        usageScope: 'exam',
        approvalStatus: 'APPROVED',
        bankReadyOnly: true,
      }),
    )
    expect(screen.queryByRole('checkbox', { name: 'Chọn Ngân hàng bank2' })).toBeNull()
    expect(screen.queryByRole('checkbox', { name: 'Chọn Ngân hàng outside' })).toBeNull()
  })

  it('shows live >70% yellow overlap amber warning banner in ExamPaperAuthoringDialog and ExamAuthoringDetailPage before submit', async () => {
    vi.mocked(service.availableQuestions).mockResolvedValue([
      {
        questionId: 'one',
        sourceQuestionId: 'source-one',
        usedCount: 1,
        maxUses: 2,
        remainingUses: 1,
        canSelect: true,
        disabledReason: null,
        isYellowPendingByOtherLecturer: true,
        yellowWarningLabel: 'Đã có người chọn, đang chờ duyệt',
      },
      {
        questionId: 'two',
        sourceQuestionId: 'source-two',
        usedCount: 1,
        maxUses: 2,
        remainingUses: 1,
        canSelect: true,
        disabledReason: null,
        isYellowPendingByOtherLecturer: true,
        yellowWarningLabel: 'Đã có người chọn, đang chờ duyệt',
      },
    ])

    const { unmount } = render(
      <ExamPaperAuthoringDialog
        preparation={preparation}
        assignment={assignment}
        blueprint={blueprint}
        clos={clos}
        paper={paper('p-yellow', [item('one', 'easy', true), item('two', 'medium', true)])}
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />,
    )

    expect(await screen.findByText(/Vượt ngưỡng trùng chờ duyệt \(> 70%\)/)).toBeInTheDocument()
    expect(screen.getByText(/2\/2 câu \(100%\)/)).toBeInTheDocument()
    unmount()

    vi.mocked(useExamPreparationDetail).mockReturnValue({
      data: {
        preparation,
        session: { id: 'session', status: 'scheduled' },
        course: { id: 'course', name: 'Môn học' },
        papers: [
          paper('one', [item('one', 'easy', true), item('two', 'medium', true)]),
          paper('two', [item('three', 'easy', false), item('four', 'medium', false)]),
        ],
        clos,
      } as NonNullable<ReturnType<typeof useExamPreparationDetail>['data']>,
      loading: false,
      error: undefined,
      refresh: vi.fn(),
      updatePaper: vi.fn(),
    })

    render(
      <MemoryRouter initialEntries={['/session/assignment']}>
        <Routes>
          <Route path="/:sessionId/:assignmentId" element={<ExamAuthoringDetailPage />} />
        </Routes>
      </MemoryRouter>,
    )

    expect(
      await screen.findByText(/Cảnh báo vượt ngưỡng 70% câu hỏi trùng chờ duyệt:/),
    ).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Gửi duyệt (2)' }))
    const submitDialog = await screen.findByRole('dialog', { name: 'Gửi bộ đề duyệt' })
    const yellowAlert = within(submitDialog).getByRole('alert')
    expect(
      within(yellowAlert).getByText(/Cảnh báo vượt ngưỡng trùng chờ duyệt \(> 70%\)/),
    ).toBeInTheDocument()
    expect(within(yellowAlert).getByText(/DE-one/)).toBeInTheDocument()
    expect(service.submitAssignment).not.toHaveBeenCalled()
  })

  it('guards ExamPaperAuthoringDialog when blueprint.totalQuestions is 0 and clears stale availableUsage in ExamAuthoringDetailPage when no drafts remain', async () => {
    const emptyBlueprint = {
      ...blueprint,
      totalQuestions: 0,
      easyCount: 0,
      mediumCount: 0,
      hardCount: 0,
    }
    const { unmount } = render(
      <ExamPaperAuthoringDialog
        preparation={preparation}
        assignment={assignment}
        blueprint={emptyBlueprint}
        clos={clos}
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />,
    )

    expect(
      await screen.findByText(/Cấu trúc bộ đề hiện có 0 câu hỏi/i),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Lưu bản nháp' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Ngân hàng câu hỏi' })).toBeDisabled()
    unmount()

    vi.mocked(service.availableQuestions).mockResolvedValue([
      {
        questionId: 'one',
        sourceQuestionId: 'source-one',
        usedCount: 1,
        maxUses: 2,
        remainingUses: 1,
        canSelect: true,
        disabledReason: null,
        isYellowPendingByOtherLecturer: true,
        yellowWarningLabel: 'Đã có người chọn, đang chờ duyệt',
      },
      {
        questionId: 'two',
        sourceQuestionId: 'source-two',
        usedCount: 1,
        maxUses: 2,
        remainingUses: 1,
        canSelect: true,
        disabledReason: null,
        isYellowPendingByOtherLecturer: true,
        yellowWarningLabel: 'Đã có người chọn, đang chờ duyệt',
      },
    ])

    vi.mocked(useExamPreparationDetail).mockReturnValue({
      data: {
        preparation,
        session: { id: 'session', status: 'scheduled' },
        course: { id: 'course', name: 'Môn học' },
        papers: [
          paper('one', [item('one', 'easy', true), item('two', 'medium', true)]),
        ],
        clos,
      } as NonNullable<ReturnType<typeof useExamPreparationDetail>['data']>,
      loading: false,
      error: undefined,
      refresh: vi.fn(),
      updatePaper: vi.fn(),
    })

    const view = render(
      <MemoryRouter initialEntries={['/session/assignment']}>
        <Routes>
          <Route path="/:sessionId/:assignmentId" element={<ExamAuthoringDetailPage />} />
        </Routes>
      </MemoryRouter>,
    )

    expect(
      await screen.findByText(/Cảnh báo vượt ngưỡng 70% câu hỏi trùng chờ duyệt:/),
    ).toBeInTheDocument()

    vi.mocked(useExamPreparationDetail).mockReturnValue({
      data: {
        preparation,
        session: { id: 'session', status: 'scheduled' },
        course: { id: 'course', name: 'Môn học' },
        papers: [
          {
            ...paper('one', [item('one', 'easy', true), item('two', 'medium', true)]),
            status: 'SUBMITTED_FOR_REVIEW',
          },
        ],
        clos,
      } as NonNullable<ReturnType<typeof useExamPreparationDetail>['data']>,
      loading: false,
      error: undefined,
      refresh: vi.fn(),
      updatePaper: vi.fn(),
    })

    view.rerender(
      <MemoryRouter initialEntries={['/session/assignment']}>
        <Routes>
          <Route path="/:sessionId/:assignmentId" element={<ExamAuthoringDetailPage />} />
        </Routes>
      </MemoryRouter>,
    )

    expect(
      screen.queryByText(/Cảnh báo vượt ngưỡng 70% câu hỏi trùng chờ duyệt:/),
    ).not.toBeInTheDocument()
  })

  it('defensively filters inactive, PENDING_CURATION, and EXCLUDED_FROM_BANK questions client-side in PaperBankDialog', async () => {
    vi.mocked(questionService.getQuestions).mockResolvedValue({
      items: [
        { ...summary('bank1'), isActive: true, bankCurationStatus: 'BANK_READY' },
        { ...summary('bank2'), isActive: true, bankCurationStatus: 'CURATED_INTO_BANK' },
        { ...summary('medium', 'medium'), isActive: false, bankCurationStatus: 'BANK_READY' },
        { ...summary('hard', 'hard'), isActive: true, bankCurationStatus: 'PENDING_CURATION' },
        { ...summary('outside'), cloId: 'clo', isActive: true, bankCurationStatus: 'EXCLUDED_FROM_BANK' },
      ],
      totalCount: 5,
      pageNumber: 1,
      pageSize: 100,
      totalPages: 1,
    })

    render(
      <PaperBankDialog
        courseId="course"
        blueprint={blueprint}
        clos={clos}
        slots={initialSlots(blueprint, clos)}
        onClose={vi.fn()}
        onApply={vi.fn()}
      />,
    )

    expect(await screen.findByRole('checkbox', { name: 'Chọn Ngân hàng bank1' })).toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: 'Chọn Ngân hàng bank2' })).toBeInTheDocument()
    expect(screen.queryByRole('checkbox', { name: 'Chọn Ngân hàng medium' })).toBeNull()
    expect(screen.queryByRole('checkbox', { name: 'Chọn Ngân hàng hard' })).toBeNull()
    expect(screen.queryByRole('checkbox', { name: 'Chọn Ngân hàng outside' })).toBeNull()
  })

  it('clears stale AI images on the source draft and never creates a duplicate on 404', async () => {
    const aiItem: PaperQuestion = {
      ...item('ai-stale', 'easy', false),
      source: 'flm_api',
      imageUrl: '/uploads/questions/202611/stale.png',
      imageDescription: 'Stale AI image',
    }
    vi.mocked(questionService.updateDraft)
      .mockRejectedValueOnce({ response: { status: 404, data: { detail: 'Không tìm thấy câu nguồn' } } })
      .mockResolvedValueOnce({ questionId: 'source-ai-stale' })

    render(
      <ExamPaperAuthoringDialog
        preparation={preparation}
        assignment={assignment}
        blueprint={blueprint}
        clos={clos}
        paper={paper('p-ai-img', [aiItem, item('two', 'medium', false)])}
        onClose={onClose}
        onSaved={onSaved}
      />,
    )

    expect(
      screen.getByText('Câu hỏi nguồn AI không hỗ trợ đính kèm hình ảnh.'),
    ).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Thêm ảnh|Đổi ảnh/ })).toBeNull()
    expect(screen.queryByLabelText('Mô tả ảnh')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Barem' }))
    expect(
      await screen.findByText(
        'Câu hỏi nguồn AI không hỗ trợ đính kèm hình ảnh. Vui lòng bấm "Bỏ ảnh" trước khi tiếp tục.',
      ),
    ).toBeInTheDocument()
    expect(screen.queryByLabelText('Tên rubric')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Bỏ ảnh' }))
    expect(screen.queryByRole('button', { name: 'Bỏ ảnh' })).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Lưu bản nháp' }))
    expect(await screen.findByText(/Không tìm thấy câu nguồn/)).toBeInTheDocument()
    expect(service.createQuestion).not.toHaveBeenCalled()
    expect(service.savePaper).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Lưu bản nháp' }))
    await waitFor(() => expect(onSaved).toHaveBeenCalled())
    expect(questionService.updateDraft).toHaveBeenCalledWith(
      'source-ai-stale',
      expect.objectContaining({ imageUrl: null, imageDescription: null, clearImage: true }),
    )
    expect(service.savePaper).toHaveBeenCalledWith('p-ai-img', ['source-ai-stale', 'source-two'])
    expect(service.createQuestion).not.toHaveBeenCalled()
  })

  it('allows manual slots to upload and remove images and forwards manual imageUrl and isPaperPrivate=true on save', async () => {
    vi.mocked(questionService.uploadQuestionImage).mockResolvedValue({
      imageUrl: '/uploads/questions/202611/manual-slot.png',
      objectKey: 'questions/202611/manual-slot.png',
      fileName: 'manual-slot.png',
      contentType: 'image/png',
      sizeBytes: 2048,
    })
    vi.mocked(service.createQuestion).mockResolvedValue({ questionId: 'created-img' })

    const { container } = render(
      <ExamPaperAuthoringDialog
        preparation={preparation}
        assignment={assignment}
        blueprint={blueprint}
        clos={clos}
        paper={paper('p-manual-img', [item('one')])}
        onClose={onClose}
        onSaved={onSaved}
      />,
    )

    fireEvent.click(screen.getByRole('tab', { name: /Câu 2/ }))
    fireEvent.change(screen.getByLabelText('Tiêu đề'), { target: { value: 'Câu có sơ đồ' } })
    fireEvent.change(screen.getByLabelText('Nội dung câu hỏi'), {
      target: { value: 'Phân tích sơ đồ tuần tự hệ thống thi vấn đáp.' },
    })
    fireEvent.change(screen.getByLabelText('Đáp án mẫu'), { target: { value: answer } })

    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement
    const file = new File(['img'], 'manual-slot.png', { type: 'image/png' })
    fireEvent.change(fileInput, { target: { files: [file] } })

    await waitFor(() => expect(questionService.uploadQuestionImage).toHaveBeenCalledWith(file))
    const descField = await screen.findByLabelText('Mô tả ảnh')
    fireEvent.change(descField, { target: { value: 'Sơ đồ tuần tự' } })

    fireEvent.click(screen.getByRole('button', { name: 'Bỏ ảnh' }))
    expect(screen.queryByLabelText('Mô tả ảnh')).toBeNull()

    const fileInputReupload = container.querySelector('input[type="file"]') as HTMLInputElement
    fireEvent.change(fileInputReupload, { target: { files: [file] } })
    const descFieldReupload = await screen.findByLabelText('Mô tả ảnh')
    fireEvent.change(descFieldReupload, { target: { value: 'Sơ đồ tuần tự mới' } })

    fireEvent.click(screen.getByRole('button', { name: 'Barem' }))
    fireEvent.change(screen.getByLabelText('Tên rubric'), { target: { value: 'Rubric sơ đồ' } })
    fireEvent.change(screen.getByLabelText('Tiêu chí 1'), { target: { value: 'Luồng chính' } })
    fireEvent.change(screen.getByLabelText('Tiêu chí 2'), { target: { value: 'Xử lý lỗi' } })
    fireEvent.click(screen.getByRole('button', { name: 'Lưu bản nháp' }))

    await waitFor(() =>
      expect(service.createQuestion).toHaveBeenCalledWith(
        expect.objectContaining({
          source: 'manual',
          imageUrl: '/uploads/questions/202611/manual-slot.png',
          imageDescription: 'Sơ đồ tuần tự mới',
          isPaperPrivate: true,
        }),
      ),
    )
  })

  it('uploads pasted clipboard image in manual slots and ignores image paste in read-only bank or AI slots', async () => {
    const pastedFile = new File(['pasted-png'], 'big-o-chart.png', { type: 'image/png' })
    vi.mocked(questionService.uploadQuestionImage).mockResolvedValue({
      imageUrl: '/uploads/questions/202611/big-o-chart.png',
      objectKey: 'questions/202611/big-o-chart.png',
      fileName: 'big-o-chart.png',
      contentType: 'image/png',
      sizeBytes: 1024,
    })

    const aiItem: PaperQuestion = {
      ...item('ai-slot', 'medium', false),
      source: 'flm_api',
    }
    const { unmount } = render(
      <ExamPaperAuthoringDialog
        preparation={preparation}
        assignment={assignment}
        blueprint={blueprint}
        clos={clos}
        paper={paper('p-paste-img', [item('one', 'easy', true)])}
        onClose={onClose}
        onSaved={onSaved}
      />,
    )

    // Slot 1 is read-only from bank -> paste must be ignored
    const bankContentField = screen.getByLabelText('Nội dung câu hỏi')
    fireEvent.paste(bankContentField, {
      clipboardData: {
        getData: () => '',
        items: [{ kind: 'file', type: 'image/png', getAsFile: () => pastedFile }],
        files: [pastedFile],
      },
    })
    expect(questionService.uploadQuestionImage).not.toHaveBeenCalled()

    // Switch to manual slot 2 -> paste image into question content uploads immediately
    fireEvent.click(screen.getByRole('tab', { name: /Câu 2/ }))
    const manualContentField = screen.getByLabelText('Nội dung câu hỏi')
    fireEvent.paste(manualContentField, {
      clipboardData: {
        getData: () => '',
        items: [{ kind: 'file', type: 'image/png', getAsFile: () => pastedFile }],
        files: [pastedFile],
      },
    })

    await waitFor(() =>
      expect(questionService.uploadQuestionImage).toHaveBeenCalledWith(pastedFile),
    )
    expect(await screen.findByLabelText('Mô tả ảnh')).toBeInTheDocument()

    // AI slot -> paste must also be ignored
    vi.mocked(questionService.uploadQuestionImage).mockClear()
    unmount()
    render(
      <ExamPaperAuthoringDialog
        preparation={preparation}
        assignment={assignment}
        blueprint={blueprint}
        clos={clos}
        paper={paper('p-paste-ai', [item('one', 'easy', true), aiItem])}
        onClose={onClose}
        onSaved={onSaved}
      />,
    )
    fireEvent.click(screen.getByRole('tab', { name: /Câu 2/ }))
    fireEvent.paste(screen.getByLabelText('Nội dung câu hỏi'), {
      clipboardData: {
        getData: () => '',
        items: [{ kind: 'file', type: 'image/png', getAsFile: () => pastedFile }],
        files: [pastedFile],
      },
    })
    expect(questionService.uploadQuestionImage).not.toHaveBeenCalled()
  })

  it('supports document-level Ctrl+V outside text fields, blocks double-paste concurrency, rejects invalid pasted images, and recovers after upload failure', async () => {
    const pastedFile = new File(['pasted-png'], 'big-o.png', { type: 'image/png' })
    const invalidGif = new File(['gif-bytes'], 'anim.gif', { type: 'image/gif' })
    const oversizePng = new File([new Uint8Array(5 * 1024 * 1024 + 1)], 'huge.png', {
      type: 'image/png',
    })

    let resolveUpload!: (value: {
      imageUrl: string
      objectKey: string
      fileName: string
      contentType: string
      sizeBytes: number
    }) => void
    const deferredUpload = new Promise<{
      imageUrl: string
      objectKey: string
      fileName: string
      contentType: string
      sizeBytes: number
    }>((resolve) => {
      resolveUpload = resolve
    })

    render(
      <ExamPaperAuthoringDialog
        preparation={preparation}
        assignment={assignment}
        blueprint={blueprint}
        clos={clos}
        paper={paper('p-paste-edges', [item('one', 'easy', true)])}
        onClose={onClose}
        onSaved={onSaved}
      />,
    )

    // Switch to manual slot 2 (focus remains on the tab button, outside <section>)
    const slot2Tab = screen.getByRole('tab', { name: /Câu 2/ })
    fireEvent.click(slot2Tab)

    // 1. Invalid MIME (image/gif) rejected before API call
    const gifEvent = new Event('paste', { bubbles: true, cancelable: true })
    Object.defineProperty(gifEvent, 'clipboardData', {
      value: {
        getData: () => '',
        items: [{ kind: 'file', type: 'image/gif', getAsFile: () => invalidGif }],
        files: [invalidGif],
      },
    })
    slot2Tab.dispatchEvent(gifEvent)
    expect(await screen.findByText('Chọn ảnh PNG, JPG hoặc WebP, tối đa 5 MB.')).toBeInTheDocument()
    expect(questionService.uploadQuestionImage).not.toHaveBeenCalled()

    // 2. Oversize (> 5MB) rejected before API call
    const oversizeEvent = new Event('paste', { bubbles: true, cancelable: true })
    Object.defineProperty(oversizeEvent, 'clipboardData', {
      value: {
        getData: () => '',
        items: [{ kind: 'file', type: 'image/png', getAsFile: () => oversizePng }],
        files: [oversizePng],
      },
    })
    slot2Tab.dispatchEvent(oversizeEvent)
    expect(questionService.uploadQuestionImage).not.toHaveBeenCalled()

    // 3. Error recovery: first valid upload rejects, lock resets so second paste succeeds
    vi.mocked(questionService.uploadQuestionImage).mockRejectedValueOnce(new Error('Upload timeout'))
    const failEvent = new Event('paste', { bubbles: true, cancelable: true })
    Object.defineProperty(failEvent, 'clipboardData', {
      value: {
        getData: () => '',
        items: [{ kind: 'file', type: 'image/png', getAsFile: () => pastedFile }],
        files: [pastedFile],
      },
    })
    slot2Tab.dispatchEvent(failEvent)
    await waitFor(() => expect(questionService.uploadQuestionImage).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Thêm ảnh' })).toBeEnabled())

    // 4. Double-paste concurrency guard: rapid double paste while in-flight calls API only once
    vi.mocked(questionService.uploadQuestionImage).mockClear()
    vi.mocked(questionService.uploadQuestionImage).mockReturnValueOnce(deferredUpload)

    const makePasteEvent = () => {
      const evt = new Event('paste', { bubbles: true, cancelable: true })
      Object.defineProperty(evt, 'clipboardData', {
        value: {
          getData: () => '',
          items: [{ kind: 'file', type: 'image/png', getAsFile: () => pastedFile }],
          files: [pastedFile],
        },
      })
      return evt
    }
    slot2Tab.dispatchEvent(makePasteEvent())
    slot2Tab.dispatchEvent(makePasteEvent())
    expect(questionService.uploadQuestionImage).toHaveBeenCalledTimes(1)

    resolveUpload({
      imageUrl: '/uploads/questions/202611/big-o.png',
      objectKey: 'questions/202611/big-o.png',
      fileName: 'big-o.png',
      contentType: 'image/png',
      sizeBytes: 1024,
    })
    expect(await screen.findByLabelText('Mô tả ảnh')).toBeInTheDocument()
  })

  it('rejects rubric name > 200, criterion name > 200, and maxScore > 2 decimal places in questionErrors', () => {
    const draft = initialSlots(blueprint, clos)[0].question
    draft.title = 'Câu hợp lệ'
    draft.content = 'Nội dung hợp lệ'
    draft.sampleAnswer = answer
    draft.rubric.name = 'R'.repeat(201)
    draft.rubric.criteria[0].criterionName = 'C'.repeat(201)
    draft.rubric.criteria[0].maxScore = 3.333
    draft.rubric.criteria[1].criterionName = 'Tiêu chí 2'
    draft.rubric.criteria[1].maxScore = 6.667

    const errors = questionErrors(draft, clos)
    expect(errors.rubricName).toBe('Tên rubric tối đa 200 ký tự.')
    expect(errors['criterion-0-name']).toBe('Tên tiêu chí tối đa 200 ký tự.')
    expect(errors['criterion-0-score']).toBe('Điểm chỉ hỗ trợ tối đa 2 chữ số thập phân.')
    expect(errors['criterion-1-score']).toBe('Điểm chỉ hỗ trợ tối đa 2 chữ số thập phân.')
  })

  it('resets touchedFields blur errors when clearing a slot at the same index in ExamPaperAuthoringDialog', async () => {
    mount()
    const titleInput = screen.getByLabelText('Tiêu đề')
    fireEvent.blur(titleInput)
    expect(screen.getByText('Nhập tiêu đề, tối đa 300 ký tự.')).toBeInTheDocument()

    fireEvent.change(screen.getByLabelText('Nội dung câu hỏi'), {
      target: { value: 'Nội dung tạm thời để hiện nút xóa' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Xóa' }))
    const confirmDialog = await screen.findByRole('dialog', { name: 'Xóa nội dung câu hỏi?' })
    expect(confirmDialog).toHaveTextContent('Toàn bộ nội dung bạn đã soạn cho câu này sẽ bị xóa')
    fireEvent.click(within(confirmDialog).getByRole('button', { name: 'Xóa nội dung' }))

    await waitFor(() => expect(screen.getByLabelText('Tiêu đề')).toHaveValue(''))
    expect(screen.queryByText('Nhập tiêu đề, tối đa 300 ký tự.')).toBeNull()
  })

  it('M3-5: uses 80% red threshold (70-79% yellow) across similarityTone, PaperSimilarityPanel, and PaperBankPromotionDialog', async () => {
    expect(similarityTone(80)).toContain('text-[#b73550]')
    expect(similarityTone(79)).toContain('text-[#94600e]')

    const { rerender } = render(
      <PaperSimilarityPanel
        report={{
          examSetId: 'set-1',
          similarityPercent: 79,
          comparedPaper: {
            examSetId: 'old',
            setCode: 'DE-79',
            sessionId: 'old-s',
            sessionTitle: 'Thi HK',
            semesterCode: 'FA26',
            questionCount: 3,
          },
          questions: [],
        }}
      />,
    )
    expect(screen.getByText('Tương đồng cao · DE-79')).toBeInTheDocument()

    rerender(
      <PaperSimilarityPanel
        report={{
          examSetId: 'set-1',
          similarityPercent: 80,
          comparedPaper: {
            examSetId: 'old',
            setCode: 'DE-80',
            sessionId: 'old-s',
            sessionTitle: 'Thi HK',
            semesterCode: 'FA26',
            questionCount: 3,
          },
          questions: [],
        }}
      />,
    )
    expect(screen.getByText('Tương đồng rất cao · DE-80')).toBeInTheDocument()

    render(
      <PaperBankPromotionDialog
        paperId="p-promo"
        setCode="DE-PROMO"
        candidates={[
          {
            questionId: 'cand-80',
            sourceQuestionId: 'src-80',
            title: 'Câu trùng 80 phần trăm',
            similarityPercent: 80,
            band: 'HIGH',
            recommendation: 'Đề xuất không thêm',
            comparedQuestionId: 'orig-80',
            comparedTitle: 'Câu gốc 80',
            comparedContent: 'Nội dung gốc 80',
          },
          {
            questionId: 'cand-75',
            sourceQuestionId: 'src-75',
            title: 'Câu trùng 75 phần trăm',
            similarityPercent: 75,
            band: 'MEDIUM',
            recommendation: 'Cân nhắc dùng câu đã có',
            comparedQuestionId: 'orig-75',
            comparedTitle: 'Câu gốc 75',
            comparedContent: 'Nội dung gốc 75',
          },
        ]}
        onClose={vi.fn()}
      />,
    )
    expect(screen.getByText('Đề xuất không thêm')).toBeInTheDocument()
    expect(screen.getByText('Cân nhắc dùng câu đã có')).toBeInTheDocument()
  })

  it('Wave 2C: pins slot.bloomLevel in PaperQuestionFields, PaperBankDialog, and AI generateFromClo, and prevents duplicate Phần 1: Phần 1: headings', async () => {
    const officialBp = {
      id: 'bp-bloom-v3',
      courseId: 'course',
      courseCode: 'PRN231',
      name: 'Khung Bloom v3',
      structureKind: 'OFFICIAL' as const,
      version: 3,
      parentStructureId: null,
      totalQuestions: 2,
      easyCount: 1,
      mediumCount: 1,
      hardCount: 0,
      durationMinutes: 15,
      requiredSetCount: 2,
      isActive: true,
      isReferenced: false,
      createdBy: 'head',
      createdAt: '2026-12-01T00:00:00Z',
      sections: [
        {
          id: 'sec-1',
          orderIndex: 1,
          title: 'Phần 1: Lý thuyết cốt lõi',
          description: null,
          durationMinutes: 7,
          slots: [
            {
              id: 'slot-bloom-pinned',
              sectionId: 'sec-1',
              slotOrderInSection: 1,
              globalOrderIndex: 1,
              questionTypeId: 'qt-1',
              questionTypeName: 'Lý thuyết',
              cloId: 'clo',
              cloCode: 'CLO1',
              difficulty: 'easy' as const,
              bloomLevel: 'Analyze' as const,
              maxPoints: 5,
              inputMode: 'VoiceOnly' as const,
              transcriptBufferSeconds: null,
              hasFollowUp: false,
              maxFollowUpQuestions: 0,
            },
            {
              id: 'slot-bloom-open',
              sectionId: 'sec-1',
              slotOrderInSection: 2,
              globalOrderIndex: 2,
              questionTypeId: 'qt-1',
              questionTypeName: 'Lý thuyết',
              cloId: 'clo',
              cloCode: 'CLO1',
              difficulty: 'medium' as const,
              bloomLevel: null,
              maxPoints: 5,
              inputMode: 'VoiceOnly' as const,
              transcriptBufferSeconds: null,
              hasFollowUp: false,
              maxFollowUpQuestions: 0,
            },
          ],
        },
      ],
    }

    vi.mocked(questionService.getQuestions).mockResolvedValue({
      items: [
        { ...summary('bank-analyze', 'easy'), questionTypeId: 'qt-1', bloomLevel: 'Analyze' },
        { ...summary('bank-remember', 'easy'), questionTypeId: 'qt-1', bloomLevel: 'Remember' },
      ],
      totalCount: 2,
      pageNumber: 1,
      pageSize: 100,
      totalPages: 1,
    })
    vi.mocked(service.availableQuestions).mockResolvedValue([
      {
        questionId: 'bank-analyze',
        sourceQuestionId: 'bank-analyze',
        questionTypeId: 'qt-1',
        usedCount: 0,
        maxUses: 2,
        remainingUses: 2,
        canSelect: true,
        disabledReason: null,
      },
      {
        questionId: 'bank-remember',
        sourceQuestionId: 'bank-remember',
        questionTypeId: 'qt-1',
        usedCount: 0,
        maxUses: 2,
        remainingUses: 2,
        canSelect: true,
        disabledReason: null,
      },
    ])

    render(
      <ExamPaperAuthoringDialog
        preparation={preparation}
        assignment={assignment}
        blueprint={blueprint}
        officialBlueprint={officialBp}
        questionTypes={[
          {
            id: 'qt-1',
            courseId: 'course',
            code: 'THEORY',
            name: 'Lý thuyết',
            description: null,
            displayOrder: 1,
            isActive: true,
            usageCount: 2,
            createdBy: 'head',
            createdAt: '2026-12-01T00:00:00Z',
            updatedAt: '2026-12-01T00:00:00Z',
          },
        ]}
        clos={clos}
        onClose={onClose}
        onSaved={onSaved}
      />,
    )

    // No duplicate "Phần 1: Phần 1:" in sidebar or slot header
    expect(screen.queryByText(/Phần 1:\s*Phần 1/)).toBeNull()
    expect(screen.getByText('Phần 1: Lý thuyết cốt lõi')).toBeInTheDocument()

    // Slot 1 pins Analyze in the field without a duplicate chip in the header.
    expect(screen.queryByRole('button', { name: 'Bloom câu hỏi' })).toBeNull()
    expect(screen.getByLabelText('Bloom câu hỏi: Analyze (cố định)')).toBeInTheDocument()
    expect(screen.queryByText(/Vị trí này được Khung đề khóa cố định bậc Bloom/)).toBeNull()

    // Open PaperBankDialog on Slot 1: Analyze is selectable; switch filter to all -> Remember is disabled due to Bloom mismatch
    fireEvent.click(screen.getByRole('button', { name: 'Ngân hàng câu hỏi' }))
    expect(await screen.findByRole('checkbox', { name: 'Chọn Ngân hàng bank-analyze' })).toBeEnabled()
    fireEvent.click(screen.getByRole('button', { name: 'Bloom' }))
    fireEvent.click(await screen.findByRole('option', { name: 'Tất cả Bloom' }))
    const rememberBox = await screen.findByRole('checkbox', { name: 'Chọn Ngân hàng bank-remember' })
    expect(rememberBox).toBeDisabled()
    expect(
      screen.getByText('Không khớp Loại câu hỏi / CLO / Bloom của các vị trí trong Khung đề'),
    ).toBeInTheDocument()
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Chọn câu từ ngân hàng' })).getByRole('button', { name: 'Hủy' }))

    // Slot 2 has bloomLevel = null -> Bloom dropdown remains editable
    fireEvent.click(screen.getByRole('tab', { name: /Câu 2/ }))
    expect(screen.queryByText(/Bloom bắt buộc:/)).toBeNull()
    expect(screen.getByRole('button', { name: 'Bloom câu hỏi' })).toBeEnabled()

    // Author Slot 2 manually so only pinned Slot 1 (bloomLevel='Analyze') remains empty -> AI generateFromClo sends targetBloomLevels=['Analyze']
    fireEvent.change(screen.getByLabelText('Tiêu đề'), { target: { value: 'Câu 2 tự soạn' } })
    vi.mocked(questionService.generateFromClo).mockResolvedValueOnce({
      courseId: 'course',
      courseCode: 'PRN231',
      source: 'flm_api',
      generatedCount: 1,
      questions: [
        {
          tempId: 'ai-analyze',
          cloCode: 'CLO1',
          title: 'Câu AI Analyze',
          content: 'Phân tích đánh đổi giữa consistency và availability.',
          modelAnswer: answer,
          keyPoints: [],
          difficulty: 'easy',
          bloomLevel: 'Analyze',
          source: 'flm_api',
          usageScope: 'exam',
          hasFollowUp: false,
          followUpPrompt: null,
          rubric: {
            name: 'Rubric AI Analyze',
            totalMaxScore: 10,
            criteria: [
              {
                criterionName: 'Phân tích',
                description: '',
                maxScore: 5,
                weight: 0.5,
                bloomLevel: 'Analyze',
                orderIndex: 1,
              },
              {
                criterionName: 'Ví dụ',
                description: '',
                maxScore: 5,
                weight: 0.5,
                bloomLevel: 'Analyze',
                orderIndex: 2,
              },
            ],
          },
        },
      ],
    })
    fireEvent.click(screen.getByRole('button', { name: 'Tạo bằng AI (1)' }))
    fireEvent.click(screen.getByRole('button', { name: 'Tạo 1 câu hỏi' }))
    await waitFor(() =>
      expect(questionService.generateFromClo).toHaveBeenCalledWith(
        expect.objectContaining({
          numberOfQuestions: 1,
          targetBloomLevels: ['Analyze'],
        }),
      ),
    )
  })

  it('shows incomplete amber chip on partial draft rows and lets lecturer pick exact subset when ready drafts exceed setCount', async () => {
    const refresh = vi.fn()
    vi.mocked(useExamPreparationDetail).mockReturnValue({
      data: {
        preparation,
        session: { id: 'session', status: 'scheduled' },
        course: { id: 'course', name: 'Môn học' },
        papers: [
          paper('one'),
          paper('two'),
          paper('three'),
          paper('partial', [item('partial')]),
        ],
        clos,
      } as NonNullable<ReturnType<typeof useExamPreparationDetail>['data']>,
      loading: false,
      error: undefined,
      refresh,
      updatePaper: vi.fn(),
    })
    vi.mocked(service.submitAssignment).mockResolvedValue({ submittedCount: 2 })

    render(
      <MemoryRouter initialEntries={['/session/assignment']}>
        <Routes>
          <Route path="/:sessionId/:assignmentId" element={<ExamAuthoringDetailPage />} />
        </Routes>
      </MemoryRouter>,
    )

    // Partial draft (1/2 questions) displays concise amber chip right on the row
    expect(screen.getByText('Thiếu 1/2 câu')).toBeInTheDocument()

    // With 3 ready drafts and setCount = 2, "Gửi duyệt (2)" pre-selects only the needed 2 drafts
    const submitBtn = screen.getByRole('button', { name: 'Gửi duyệt (2)' })
    await waitFor(() => expect(submitBtn).toBeEnabled())
    fireEvent.click(submitBtn)
    const submitDialog = await screen.findByRole('dialog', { name: 'Gửi bộ đề duyệt' })
    const cbOne = within(submitDialog).getByRole('checkbox', { name: /DE-one/ })
    const cbTwo = within(submitDialog).getByRole('checkbox', { name: /DE-two/ })
    const cbThree = within(submitDialog).getByRole('checkbox', { name: /DE-three/ })
    expect(cbOne).toBeChecked()
    expect(cbTwo).toBeChecked()
    expect(cbThree).not.toBeChecked()

    // Swap DE-one for DE-three so lecturer chooses exact 2 drafts to submit
    fireEvent.click(cbOne)
    fireEvent.click(cbThree)
    fireEvent.click(within(submitDialog).getByRole('button', { name: 'Xác nhận gửi' }))

    await waitFor(() =>
      expect(service.submitAssignment).toHaveBeenCalledWith('assignment', ['two', 'three']),
    )
    await waitFor(() => expect(refresh).toHaveBeenCalled())
  })

  it('renders lecturer blueprint preview in 2 columns and omits voice-only badges on TEXT_WRITING slots', async () => {
    vi.mocked(officialBlueprintService.getVersion).mockResolvedValue({
      id: 'blueprint',
      courseId: 'course',
      courseCode: 'SWD392',
      name: 'Khung đề chuẩn SE — 2 Phần · 4 Câu',
      structureKind: 'OFFICIAL',
      version: 2,
      parentStructureId: null,
      totalQuestions: 4,
      easyCount: 1,
      mediumCount: 2,
      hardCount: 1,
      durationMinutes: 20,
      requiredSetCount: 4,
      isActive: true,
      isReferenced: false,
      createdBy: 'tbm-1',
      createdAt: '2026-12-07T00:00:00Z',
      sections: [
        {
          id: 'sec-1',
          orderIndex: 1,
          title: 'Lý thuyết nền tảng',
          description: null,
          durationMinutes: 8,
          hasStrictSlotTimers: false,
          allowSlotCarryOver: false,
          slots: [
            {
              id: 'sl-1',
              sectionId: 'sec-1',
              slotOrderInSection: 1,
              globalOrderIndex: 1,
              questionTypeId: 'qt-oral',
              questionTypeName: 'Lý thuyết kiến trúc',
              archetypeCode: 'ORAL_STANDARD',
              gradingMode: 'TRANSCRIPT_RUBRIC',
              cloId: null,
              cloCode: null,
              difficulty: 'easy',
              bloomLevel: 'Understand',
              maxPoints: 2,
              inputMode: 'VoiceWithTranscriptEdit',
              transcriptBufferSeconds: 60,
              hasFollowUp: false,
              maxFollowUpQuestions: 0,
            },
          ],
        },
        {
          id: 'sec-2',
          orderIndex: 2,
          title: 'Tình huống & Tự luận',
          description: null,
          durationMinutes: 12,
          hasStrictSlotTimers: false,
          allowSlotCarryOver: false,
          slots: [
            {
              id: 'sl-4',
              sectionId: 'sec-2',
              slotOrderInSection: 1,
              globalOrderIndex: 4,
              questionTypeId: 'qt-writing',
              questionTypeName: 'Đề xuất giải pháp (Tự luận)',
              archetypeCode: 'TEXT_WRITING',
              gradingMode: 'TEXT_RUBRIC',
              cloId: null,
              cloCode: null,
              difficulty: 'medium',
              bloomLevel: 'Evaluate',
              maxPoints: 3,
              inputMode: 'VoiceOnly',
              transcriptBufferSeconds: null,
              hasFollowUp: true,
              maxFollowUpQuestions: 2,
            },
          ],
        },
      ],
    })
    const detailData = {
      preparation,
      session: { id: 'session', status: 'scheduled' },
      course: { id: 'course', name: 'Software Architecture and Design' },
      papers: [] as ExamPaper[],
      clos,
    }
    vi.mocked(useExamPreparationDetail).mockReturnValue({
      data: detailData as NonNullable<ReturnType<typeof useExamPreparationDetail>['data']>,
      loading: false,
      error: undefined,
      refresh: vi.fn(),
      updatePaper: vi.fn(),
    })

    render(
      <MemoryRouter initialEntries={['/session/assignment']}>
        <Routes>
          <Route path="/:sessionId/:assignmentId" element={<ExamAuthoringDetailPage />} />
        </Routes>
      </MemoryRouter>,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Xem cấu trúc' }))
    const dialog = await screen.findByRole('dialog', {
      name: /Khung đề v2: Khung đề chuẩn SE — 2 Phần · 4 Câu/,
    })
    expect(dialog.className).toContain('max-w-5xl')
    expect(within(dialog).getByText(/Câu 1:/)).toBeInTheDocument()
    expect(within(dialog).getByText(/Câu 4:/)).toBeInTheDocument()
    expect(within(dialog).getByText('Sửa nhận diện 60s')).toBeInTheDocument()
    expect(within(dialog).queryByText('Chỉ ghi âm')).not.toBeInTheDocument()
    expect(within(dialog).queryByText(/Hỏi phụ tối đa/i)).not.toBeInTheDocument()
  })

  it('hides CLO/Bloom/Difficulty on ENT001 and auto-balances prepSeconds <-> answerSeconds in PaperQuestionFields', async () => {
    vi.mocked(service.createQuestion).mockResolvedValue({ questionId: 'ent-created-q1' })
    const entBlueprint: OfficialBlueprintDto = {
      id: 'bp-ent',
      courseId: 'course-ent',
      courseCode: 'ENT001',
      structureKind: 'OFFICIAL',
      parentStructureId: null,
      createdBy: 'head-1',
      version: 2,
      name: 'PEN401 ENT001',
      totalQuestions: 1,
      durationMinutes: 7,
      easyCount: 0,
      mediumCount: 1,
      hardCount: 0,
      requiredSetCount: 2,
      isActive: true,
      isReferenced: false,
      createdAt: '2026-12-17T00:00:00Z',
      sections: [
        {
          id: 'sec-2',
          orderIndex: 2,
          title: 'Part 2: Read, Listen and Answer',
          description: null,
          durationMinutes: 7,
          hasStrictSlotTimers: true,
          allowSlotCarryOver: false,
          slots: [
            {
              id: 'slot-2-1',
              sectionId: 'sec-2',
              slotOrderInSection: 1,
              globalOrderIndex: 1,
              questionTypeId: 'qt-read',
              questionTypeName: 'Đọc hiểu & Trả lời miệng',
              questionTypeCode: 'READING_MULTI_ORAL',
              archetypeCode: 'STIMULUS_MULTI_ORAL',
              gradingMode: 'AUDIO_NATIVE_RUBRIC',
              cloId: null,
              cloCode: null,
              difficulty: 'medium',
              bloomLevel: null,
              maxPoints: 10,
              inputMode: 'VoiceOnly',
              transcriptBufferSeconds: null,
              hasFollowUp: false,
              maxFollowUpQuestions: 0,
              durationSeconds: 420,
              prepSeconds: 240,
              minSubItems: 1,
              maxSubItems: 3,
              maxAudioPlays: null,
              allowNotepad: false,
              keepStimulusVisible: true,
            },
          ],
        },
      ],
    }
    const entPrep = {
      courseId: 'course-ent',
      courseCode: 'ENT001',
      title: 'Thi cuối kỳ ENT001',
      sessionId: 'session-ent',
    }
    const entFlatBlueprint: ExamBlueprint = {
      ...blueprint,
      id: 'bp-ent',
      totalQuestions: 1,
      durationMinutes: 7,
      easyCount: 0,
      mediumCount: 1,
      hardCount: 0,
    }

    render(
      <ExamPaperAuthoringDialog
        preparation={entPrep}
        assignment={{ ...assignment, structureId: 'bp-ent' }}
        blueprint={entFlatBlueprint}
        officialBlueprint={entBlueprint}
        clos={clos}
        onClose={onClose}
        onSaved={onSaved}
      />,
    )

    // CLO, Bloom, Difficulty and removed prep <-> answer time split box are hidden on ENT001
    expect(screen.queryByText('Chuẩn đầu ra (CLO)')).toBeNull()
    expect(screen.queryByText('Bloom của câu hỏi')).toBeNull()
    expect(screen.queryByText(/Trung bình/)).toBeNull()
    expect(screen.queryByLabelText('Thời gian đọc đề / chuẩn bị (giây)')).toBeNull()
    expect(screen.queryByLabelText('Thời gian trả lời (giây)')).toBeNull()

    // Fill required fields; Part 2 default PEN rubric (2 criteria 7/3) is pre-populated automatically
    fireEvent.change(screen.getByLabelText('Tiêu đề'), { target: { value: 'Reading Passage 2.1' } })
    fireEvent.change(screen.getByLabelText('Nội dung bài đọc'), {
      target: { value: 'Read this passage about remote work trends.' },
    })
    fireEvent.change(screen.getByLabelText('Đáp án mẫu'), { target: { value: answer } })
    fireEvent.change(screen.getByLabelText('Câu hỏi con #1'), {
      target: { value: 'What is the main advantage mentioned?' },
    })
    fireEvent.change(screen.getByLabelText('Đáp án chuẩn câu con #1'), {
      target: { value: 'Flexible schedule and reduced commute time.' },
    })

    fireEvent.click(screen.getByRole('button', { name: 'Barem' }))
    expect((screen.getByLabelText('Tên rubric') as HTMLInputElement).value).toBe(
      'Part 2 Comprehension & Speaking Rubric (PEN)',
    )
    expect((screen.getByLabelText('Tiêu chí 1') as HTMLInputElement).value).toBe(
      'Comprehension & Answer Accuracy',
    )
    expect((screen.getByLabelText('Tiêu chí 2') as HTMLInputElement).value).toBe(
      'Pronunciation & Intelligibility',
    )
    fireEvent.click(screen.getByRole('button', { name: 'Lưu bản nháp' }))

    await waitFor(() =>
      expect(service.createQuestion).toHaveBeenCalledWith(
        expect.objectContaining({
          title: 'Reading Passage 2.1',
        }),
      ),
    )
  })

  it('allows bank questions of any difficulty on ENT001 in paperReady, placementPlan, and PaperBankDialog', async () => {
    const entBlueprint: OfficialBlueprintDto = {
      id: 'bp-ent-bank',
      courseId: 'course-ent',
      courseCode: 'ENT001',
      structureKind: 'OFFICIAL',
      parentStructureId: null,
      createdBy: 'head-1',
      version: 2,
      name: 'PEN401 ENT001',
      totalQuestions: 1,
      durationMinutes: 5,
      easyCount: 0,
      mediumCount: 1,
      hardCount: 0,
      requiredSetCount: 2,
      isActive: true,
      isReferenced: false,
      createdAt: '2026-12-17T00:00:00Z',
      sections: [
        {
          id: 'sec-1',
          orderIndex: 1,
          title: 'Part 1: Cloze',
          description: null,
          durationMinutes: 5,
          hasStrictSlotTimers: true,
          allowSlotCarryOver: false,
          slots: [
            {
              id: 'slot-1-1',
              sectionId: 'sec-1',
              slotOrderInSection: 1,
              globalOrderIndex: 1,
              questionTypeId: 'qt-cloze',
              questionTypeName: 'Đọc điền khuyết',
              questionTypeCode: 'READ_ALOUD_CLOZE',
              archetypeCode: 'ORAL_CLOZE_READ_ALOUD',
              gradingMode: 'AUDIO_NATIVE_RUBRIC',
              cloId: null,
              cloCode: null,
              difficulty: 'medium',
              bloomLevel: null,
              maxPoints: 10,
              inputMode: 'VoiceOnly',
              transcriptBufferSeconds: null,
              hasFollowUp: false,
              maxFollowUpQuestions: 0,
              durationSeconds: 300,
              prepSeconds: 30,
              minSubItems: 0,
              maxSubItems: 0,
              maxAudioPlays: null,
              allowNotepad: false,
              keepStimulusVisible: true,
            },
          ],
        },
      ],
    }
    const entFlatBlueprint: ExamBlueprint = {
      ...blueprint,
      id: 'bp-ent-bank',
      totalQuestions: 1,
      durationMinutes: 5,
      easyCount: 0,
      mediumCount: 1,
      hardCount: 0,
    }
    const easyPaperQuestion: PaperQuestion = {
      ...item('ent-q1', 'easy', true),
      structureSlotId: 'slot-1-1',
      questionTypeId: 'qt-cloze',
      difficulty: 'easy',
    }
    expect(paperReady(paper('ent-p1', [easyPaperQuestion]), entFlatBlueprint, clos, entBlueprint)).toBe(true)

    const slots = initialSlots(entFlatBlueprint, clos, undefined, entBlueprint)
    const planned = placementPlan(
      slots,
      [
        {
          difficulty: 'easy',
          question: {
            ...slots[0].question,
            id: 'bank-easy-1',
            items: [{ orderIndex: 1, promptText: 'Blank', expectedAnswer: 'word', scoringNotes: '', internalWeight: 1 }],
            originId: 'bank-easy-1',
            origin: 'bank',
            questionTypeId: 'qt-cloze',
          },
        },
      ],
      { emptyOnly: true, ignoreDifficulty: true },
    )
    expect(planned[0].target).toBe(0)

    vi.mocked(questionService.getQuestions).mockResolvedValue({
      items: [
        {
          ...summary('ent-easy-bank', 'easy'),
          itemCount: 1,
          courseId: 'course-ent',
          questionTypeId: 'qt-cloze',
          questionTypeName: 'Đọc điền khuyết',
          isActive: true,
          bankCurationStatus: 'BANK_READY',
        },
      ],
      totalCount: 1,
      pageNumber: 1,
      pageSize: 100,
      totalPages: 1,
    })
    vi.mocked(service.availableQuestions).mockResolvedValue([
      {
        questionId: 'ent-easy-bank',
        sourceQuestionId: 'ent-easy-bank',
        questionTypeId: 'qt-cloze',
        questionTypeName: 'Đọc điền khuyết',
        usedCount: 0,
        maxUses: 1,
        remainingUses: 1,
        canSelect: true,
        disabledReason: null,
        bankUsageCount: 0,
        isYellowPendingByOtherLecturer: false,
      },
    ])

    render(
      <PaperBankDialog
        courseId="course-ent"
        courseCode="ENT001"
        blueprint={entFlatBlueprint}
        clos={clos}
        slots={slots}
        onClose={vi.fn()}
        onApply={vi.fn()}
      />,
    )

    const checkbox = await screen.findByRole('checkbox', { name: 'Chọn Ngân hàng ent-easy-bank' })
    expect(checkbox).not.toBeDisabled()
    expect(screen.queryByRole('button', { name: /Độ khó/i })).toBeNull()
    expect(screen.queryByRole('button', { name: /Lọc CLO/i })).toBeNull()
    expect(screen.queryByRole('button', { name: /Bloom/i })).toBeNull()
  })

  it('ENT course without active CLOs allows saving with cloId: null, exempts bank CLO lock, sets archetypeCode in emptyQuestion, and discard only calls onClose', async () => {
    const seededDraft = emptyQuestion('', {
      isEnglishCourse: true,
      archetypeCode: 'ORAL_CLOZE_READ_ALOUD',
    })
    expect(seededDraft.archetypeCode).toBe('ORAL_CLOZE_READ_ALOUD')
    expect(
      questionErrors(
        { ...seededDraft, title: 'Part 1 Cloze', content: 'Fill blanks', sampleAnswer: answer },
        clos,
        null,
        null,
        undefined,
        { isEnglishCourse: true },
      ).cloId,
    ).toBeUndefined()

    const entBp: ExamBlueprint = {
      ...blueprint,
      id: 'bp-ent-noclo',
      totalQuestions: 1,
      durationMinutes: 10,
      easyCount: 0,
      mediumCount: 1,
      hardCount: 0,
      cloIds: [],
    }
    const entPrep: ExamPreparation = {
      ...preparation,
      courseId: 'course-ent-0',
      courseCode: 'ENT403',
    }
    vi.mocked(service.createPaper).mockResolvedValue({
      ...paper('ent-draft', []),
      id: 'ent-draft',
      setCode: 'DE-ENT-01',
    })
    vi.mocked(service.createQuestion).mockResolvedValue({ questionId: 'ent-q-created' })
    vi.mocked(service.savePaper).mockResolvedValue({})

    const closeSpy = vi.fn()
    const savedSpy = vi.fn()
    render(
      <ExamPaperAuthoringDialog
        preparation={entPrep}
        assignment={null}
        blueprint={entBp}
        clos={[]}
        onClose={closeSpy}
        onSaved={savedSpy}
      />,
    )

    // No red CLO banner and Save button is enabled for ENT without active CLOs
    expect(screen.queryByText(/Không còn CLO đang hoạt động/i)).toBeNull()
    const saveBtn = screen.getByRole('button', { name: /Lưu bản nháp/i })
    expect(saveBtn).not.toBeDisabled()

    // Type dirty changes then discard -> must ONLY call onClose, never onSaved
    fireEvent.change(screen.getByPlaceholderText('Tên ngắn gọn giúp nhận diện câu hỏi'), {
      target: { value: 'Part 1 Cloze Draft' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Hủy' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Bỏ thay đổi' }))
    expect(closeSpy).toHaveBeenCalledTimes(1)
    expect(savedSpy).not.toHaveBeenCalled()

    const entOfficialBp: OfficialBlueprintDto = {
      id: 'bp-ent-noclo',
      courseId: 'course-ent-0',
      courseCode: 'ENT403',
      name: 'Khung đề ENT403',
      structureKind: 'OFFICIAL',
      version: 1,
      parentStructureId: null,
      isActive: true,
      isReferenced: false,
      totalQuestions: 1,
      durationMinutes: 10,
      easyCount: 0,
      mediumCount: 1,
      hardCount: 0,
      requiredSetCount: 1,
      createdBy: 'head-1',
      createdAt: '2026-01-01',
      sections: [
        {
          id: 'sec-ent-1',
          orderIndex: 1,
          title: 'Part 1',
          description: null,
          durationMinutes: 10,
          hasStrictSlotTimers: false,
          allowSlotCarryOver: false,
          slots: [
            {
              id: 'slot-ent-1',
              sectionId: 'sec-ent-1',
              slotOrderInSection: 1,
              globalOrderIndex: 1,
              questionTypeId: 'qt-cloze',
              questionTypeName: 'Cloze',
              archetypeCode: 'ORAL_CLOZE_READ_ALOUD',
              gradingMode: 'AUDIO_NATIVE_RUBRIC',
              cloId: null,
              cloCode: null,
              difficulty: 'medium',
              bloomLevel: null,
              maxPoints: 10,
              inputMode: 'VoiceOnly',
              transcriptBufferSeconds: null,
              hasFollowUp: false,
              maxFollowUpQuestions: 0,
              durationSeconds: null,
              prepSeconds: null,
              minSubItems: 0,
              maxSubItems: 0,
              maxAudioPlays: null,
              allowNotepad: false,
              keepStimulusVisible: true,
            },
          ],
        },
      ],
    }

    // Re-render and save a valid ENT manual question -> cloId must be null (never '')
    cleanup()
    const closeSpy2 = vi.fn()
    const savedSpy2 = vi.fn()
    render(
      <ExamPaperAuthoringDialog
        preparation={entPrep}
        assignment={null}
        blueprint={entBp}
        officialBlueprint={entOfficialBp}
        clos={[]}
        onClose={closeSpy2}
        onSaved={savedSpy2}
      />,
    )
    fireEvent.change(screen.getByPlaceholderText('Tên ngắn gọn giúp nhận diện câu hỏi'), {
      target: { value: 'ENT Question 1' },
    })
    fireEvent.change(screen.getByLabelText(/Nội dung câu hỏi/i), {
      target: { value: 'Read aloud the 5 missing words clearly.' },
    })
    fireEvent.change(screen.getByLabelText(/Đáp án mẫu/i), {
      target: { value: answer },
    })
    fireEvent.click(screen.getByRole('button', { name: /Lưu bản nháp/i }))
    await waitFor(() =>
      expect(service.createQuestion).toHaveBeenCalledWith(
        expect.objectContaining({ cloId: null }),
      ),
    )

    // PaperBankDialog for ENT ignores legacy cloId even when clos is empty
    cleanup()
    const entSlots = initialSlots(entBp, [])
    vi.mocked(questionService.getQuestions).mockResolvedValue({
      items: [
        {
          ...summary('ent-old-clo-q', 'easy'),
          courseId: 'course-ent-0',
          cloId: 'legacy-clo-id',
          isActive: true,
          bankCurationStatus: 'BANK_READY',
        },
      ],
      totalCount: 1,
      pageNumber: 1,
      pageSize: 100,
      totalPages: 1,
    })
    vi.mocked(service.availableQuestions).mockResolvedValue([
      {
        questionId: 'ent-old-clo-q',
        sourceQuestionId: 'ent-old-clo-q',
        usedCount: 0,
        maxUses: 1,
        remainingUses: 1,
        canSelect: true,
        disabledReason: null,
        bankUsageCount: 0,
        isYellowPendingByOtherLecturer: false,
      },
    ])
    render(
      <PaperBankDialog
        courseId="course-ent-0"
        courseCode="ENT403"
        blueprint={entBp}
        clos={[]}
        slots={entSlots}
        onClose={vi.fn()}
        onApply={vi.fn()}
      />,
    )
    const bankCheckbox = await screen.findByRole('checkbox', {
      name: 'Chọn Ngân hàng ent-old-clo-q',
    })
    expect(bankCheckbox).not.toBeDisabled()
    expect(screen.queryByText('Ngoài phạm vi CLO')).toBeNull()

    // ExamPaperReviewDrawer hides difficulty/Bloom/CLO for ENT courses
    cleanup()
    render(
      <ExamPaperReviewDrawer
        paper={{ ...paper('ent-review'), courseCode: 'ENT403' }}
        author="Giảng viên"
        clos={clos}
        readOnly
        reviewer={false}
        onClose={vi.fn()}
        onReviewed={vi.fn()}
      />,
    )
    expect(screen.queryByText('CLO1')).toBeNull()
    expect(screen.queryByText(/Bloom mục tiêu/i)).toBeNull()
  })
})
