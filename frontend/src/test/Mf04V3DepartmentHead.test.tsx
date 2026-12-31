import { savedQuestion } from '@/lib/examPaperAuthoring'
import { preparationError } from '@/lib/examPreparation'
import { StrictMode } from 'react'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CourseExamSetBankPanel } from '@/components/official-exams/CourseExamSetBankPanel'
import { CourseQuestionTypesPanel } from '@/components/official-exams/CourseQuestionTypesPanel'
import { ExamBankDeliverySelector } from '@/components/official-exams/ExamBankDeliverySelector'
import {
  CourseBlueprintList,
  OfficialBlueprintEditorPanel,
} from '@/components/official-exams/OfficialBlueprintEditorPanel'
import { ExamPreparationDetailPage } from '@/pages/department-head/ExamPreparationDetailPage'
import { classService } from '@/services/class.service'
import { courseCloService } from '@/services/courseClo.service'
import { courseQuestionTypeService } from '@/services/courseQuestionType.service'
import { examPreparationService } from '@/services/examPreparation.service'
import { examSetBankService } from '@/services/examSetBank.service'
import { lecturerAssignmentService } from '@/services/lecturerAssignment.service'
import { officialBlueprintService } from '@/services/officialBlueprint.service'
import { officialExamService } from '@/services/officialExam.service'
import type { ExamPaper, ExamPreparation } from '@/types/examPreparation.types'
import type {
  CourseQuestionTypeDto,
  ExamSetBankItemDto,
  OfficialBlueprintDto,
  OfficialBlueprintSlotDto,
} from '@/types/mf04V3.types'

vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({
    user: { id: 'head-1', role: 'DepartmentHead', fullName: 'Trưởng BM', email: 'head@fpt.edu.vn' },
    isAuthenticated: true,
  }),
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
    activateVersion: vi.fn(),
    deactivateVersion: vi.fn(),
  },
}))

vi.mock('@/services/courseClo.service', () => ({
  courseCloService: {
    getManagedCourses: vi.fn(),
    list: vi.fn(),
  },
}))

vi.mock('@/services/examSetBank.service', () => ({
  examSetBankService: {
    list: vi.fn(),
    listAuthoringAssignments: vi.fn(),
    createAuthoringAssignments: vi.fn(),
    revokeHandedOverSet: vi.fn(),
  },
}))

vi.mock('@/services/examPreparation.service', () => ({
  examPreparationService: {
    list: vi.fn(),
    papers: vi.fn(),
    paperById: vi.fn(),
    blueprint: vi.fn(),
    similarity: vi.fn(),
    history: vi.fn(),
    decide: vi.fn(),
    handOver: vi.fn(),
    updateAssignment: vi.fn(),
    deleteAssignment: vi.fn(),
    switchBlueprintVersion: vi.fn(),
  },
}))

vi.mock('@/services/officialExam.service', () => ({
  officialExamService: {
    getSessions: vi.fn(),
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

const sampleQuestionType: CourseQuestionTypeDto = {
  id: 'qt-1',
  courseId: 'course-1',
  code: 'THEORY',
  name: 'Lý thuyết nền tảng',
  description: null,
  displayOrder: 1,
  isActive: true,
  usageCount: 3,
  createdBy: 'head-1',
  createdAt: '2026-12-01T00:00:00Z',
  updatedAt: '2026-12-01T00:00:00Z',
}

function makeBlueprintSlot(
  index: number,
  overrides: Partial<OfficialBlueprintSlotDto> = {},
): OfficialBlueprintSlotDto {
  return {
    id: `slot-${index}`,
    sectionId: 'sec-1',
    slotOrderInSection: index,
    globalOrderIndex: index,
    questionTypeId: 'qt-1',
    questionTypeName: 'Lý thuyết nền tảng',
    cloId: 'clo-1',
    cloCode: 'CLO1',
    difficulty: 'medium',
    bloomLevel: 'Apply',
    maxPoints: 5,
    inputMode: 'VoiceOnly',
    transcriptBufferSeconds: null,
    hasFollowUp: false,
    maxFollowUpQuestions: 0,
    ...overrides,
  }
}

function makeBlueprint(overrides: Partial<OfficialBlueprintDto> = {}): OfficialBlueprintDto {
  return {
    id: 'bp-v1',
    courseId: 'course-1',
    courseCode: 'SWP391',
    name: 'Khung đề SWP391',
    structureKind: 'OFFICIAL',
    version: 1,
    parentStructureId: null,
    totalQuestions: 2,
    easyCount: 1,
    mediumCount: 1,
    hardCount: 0,
    durationMinutes: 20,
    requiredSetCount: 5,
    isActive: true,
    isReferenced: false,
    createdBy: 'head-1',
    createdAt: '2026-12-01T00:00:00Z',
    sections: [
      {
        id: 'sec-1',
        orderIndex: 1,
        title: 'Phần 1: Nền tảng',
        description: null,
        durationMinutes: 20,
        slots: [
          makeBlueprintSlot(1, { difficulty: 'easy', bloomLevel: 'Understand', maxPoints: 5 }),
          makeBlueprintSlot(2, { difficulty: 'medium', bloomLevel: 'Apply', maxPoints: 5 }),
        ],
      },
    ],
    ...overrides,
  }
}

function makeBankItem(id: string, overrides: Partial<ExamSetBankItemDto> = {}): ExamSetBankItemDto {
  return {
    id,
    courseId: 'course-1',
    structureId: 'bp-v1',
    structureVersion: 1,
    assignmentId: null,
    setCode: `SET-${id}`,
    status: 'OFFICIAL',
    isSampleSet: false,
    isActive: true,
    createdBy: 'lec-1',
    createdByName: 'GV Nguyễn A',
    approvedBy: 'head-1',
    approvedAt: '2026-12-01T00:00:00Z',
    questionCount: 2,
    usedInCurrentSemester: false,
    currentSemesterSessionTitle: null,
    pastUsageCount: 0,
    pastSemesterCodes: [],
    handedOverToCurrentSession: false,
    sessionSetId: null,
    canRevokeFromCurrentSession: false,
    ...overrides,
  }
}

function makePreparation(overrides: Partial<ExamPreparation> = {}): ExamPreparation {
  return {
    id: 'prep-1',
    sessionId: 'session-1',
    title: 'Kỳ thi SWP391 FE',
    courseId: 'course-1',
    courseCode: 'SWP391',
    semesterId: 'sem-1',
    semesterCode: 'FA26',
    examStructureId: 'bp-v1',
    status: 'IN_PROGRESS',
    requiredSetCount: 2,
    approvedSetCount: 2,
    handedOverSetCount: 0,
    handedOverSets: [],
    deadline: '2099-12-31T10:00:00Z',
    notes: null,
    requestedAt: '2026-12-01T00:00:00Z',
    handedOverAt: null,
    assignments: [],
    ...overrides,
  }
}

function makePaper(id: string, overrides: Partial<ExamPaper> = {}): ExamPaper {
  return {
    id,
    assignmentId: null,
    structureId: 'bp-v1',
    courseId: 'course-1',
    sessionId: 'session-1',
    createdBy: 'lec-1',
    setCode: `SWP391-${id}`,
    status: 'OFFICIAL',
    reviewNotes: null,
    submittedAt: '2026-12-01T08:00:00Z',
    approvedAt: '2026-12-01T09:00:00Z',
    handedOverAt: null,
    generatedAt: '2026-12-01T07:00:00Z',
    isSampleSet: false,
    isActive: true,
    questions: [
      {
        questionId: `${id}-q1`,
        sourceQuestionId: null,
        sectionOrderIndex: 1,
        sectionTitle: 'Lý thuyết nền tảng',
        questionTypeId: 'qt-1',
        questionTypeName: 'Lý thuyết nền tảng',
        maxPoints: 5,
        orderIndex: 1,
        title: 'Trình bày Clean Architecture',
        content: 'Nêu nguyên tắc phụ thuộc trong Clean Architecture.',
        bloomLevel: 'Understand',
        difficulty: 'easy',
        cloId: null,
        sampleAnswer: 'Phụ thuộc chỉ hướng vào tầng Domain lõi của hệ thống.',
        imageUrl: null,
        imageDescription: null,
        rubricName: 'Rubric chuẩn',
        totalMaxScore: 10,
        criteria: [
          {
            name: 'Giải thích đúng nguyên tắc',
            description: 'Nêu đủ quy tắc phụ thuộc',
            maxScore: 10,
            weight: 1,
            bloomLevel: 'Understand',
            orderIndex: 1,
          },
        ],
      },
    ],
    ...overrides,
  }
}

describe('MF-04 Redesign v3 — Department Head (Trưởng Bộ Môn) Wave 3 Verification', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    vi.mocked(courseCloService.list).mockResolvedValue([
      {
        id: 'clo-1',
        courseId: 'course-1',
        cloCode: 'CLO1',
        description: 'Hiểu kiến trúc phần mềm',
        bloomLevel: 'Understand',
        orderIndex: 1,
        isActive: true,
        createdAt: '2026-12-01T00:00:00Z',
      },
    ])
    vi.mocked(courseCloService.getManagedCourses).mockResolvedValue([
      { id: 'course-1', code: 'SWP391', name: 'Software Development Project' },
    ])
    vi.mocked(classService.listSemesters).mockResolvedValue([
      {
        id: 'sem-1',
        code: 'FA26',
        name: 'Fall 2026',
        startDate: '2026-09-01',
        endDate: '2026-12-31',
        isActive: true,
      },
    ])
    vi.mocked(lecturerAssignmentService.offerings).mockResolvedValue([])
    vi.mocked(lecturerAssignmentService.assignments).mockResolvedValue([])
    vi.mocked(examSetBankService.listAuthoringAssignments).mockResolvedValue([])
    vi.mocked(examPreparationService.history).mockResolvedValue([])
    vi.mocked(examPreparationService.similarity).mockResolvedValue({
      examSetId: 'any',
      similarityPercent: 0,
      comparedPaper: null,
      questions: [],
    })
  })

  afterEach(() => {
    cleanup()
  })

  it('CourseQuestionTypesPanel handles code=null on toggle/edit without TypeError, enforces maxLength=40, and uses clean Vietnamese on 409', async () => {
    const nullCodeItem: CourseQuestionTypeDto = {
      ...sampleQuestionType,
      id: 'qt-null',
      code: null,
      name: 'Phân tích tình huống mở',
    }
    vi.mocked(courseQuestionTypeService.list).mockResolvedValue([nullCodeItem])
    vi.mocked(courseQuestionTypeService.update).mockResolvedValue({
      ...nullCodeItem,
      isActive: false,
    })
    vi.mocked(courseQuestionTypeService.remove).mockRejectedValue({
      response: { status: 409, data: { detail: 'QUESTION_TYPE_IN_USE: Đang được sử dụng' } },
    })

    render(<CourseQuestionTypesPanel courseId="course-1" courseCode="SWP391" />)
    expect(await screen.findByText('Phân tích tình huống mở')).toBeInTheDocument()

    // Toggle active on code: null item does not throw TypeError and preserves code: null
    fireEvent.click(screen.getByRole('button', { name: 'Sửa' }))
    const statusDialog = screen.getByRole('dialog', { name: 'Cập nhật loại câu hỏi' })
    fireEvent.click(within(statusDialog).getByRole('switch', { name: 'Hoạt động' }))
    fireEvent.click(within(statusDialog).getByRole('button', { name: 'Lưu thay đổi' }))
    await waitFor(() =>
      expect(courseQuestionTypeService.update).toHaveBeenCalledWith(
        'course-1',
        'qt-null',
        expect.objectContaining({
          code: null,
          name: 'Phân tích tình huống mở',
          isActive: false,
        }),
      ),
    )

    // Edit modal renders empty code string with maxLength=40 and rejects > 40 chars
    fireEvent.click(screen.getByRole('button', { name: 'Sửa' }))
    const editDialog = await screen.findByRole('dialog', { name: 'Cập nhật loại câu hỏi' })
    const codeInput = within(editDialog).getByLabelText(/Mã loại câu hỏi/i) as HTMLInputElement
    expect(codeInput.value).toBe('')
    expect(codeInput.maxLength).toBe(40)
    fireEvent.change(codeInput, { target: { value: 'A'.repeat(41) } })
    fireEvent.submit(editDialog.querySelector('form')!)
    expect(await within(editDialog).findByText(/tối đa 40 ký tự/i)).toBeInTheDocument()
    fireEvent.click(within(editDialog).getByRole('button', { name: 'Hủy' }))

    // 409 QUESTION_TYPE_IN_USE offers Vietnamese deactivate CTA without exposing "(isActive = false)"
    fireEvent.click(
      screen.getByRole('button', { name: 'Xóa loại câu hỏi Phân tích tình huống mở' }),
    )
    const deleteDialog = await screen.findByRole('alertdialog')
    fireEvent.click(within(deleteDialog).getByRole('button', { name: 'Xóa loại câu hỏi' }))
    const deactivateBtn = await within(deleteDialog).findByRole('button', {
      name: 'Chuyển sang Ngừng hoạt động',
    })
    expect(deactivateBtn.textContent).not.toContain('isActive = false')
    expect(within(deleteDialog).queryByText(/isActive = false/i)).toBeNull()
  })

  it('lists independent v1 blueprints, keeping old versions and disabled groups out of the default rows', async () => {
    const summary = { ...makeBlueprint(), sectionCount: 1, requiredSetCount: 1, isActive: true }
    vi.mocked(officialBlueprintService.listVersions).mockResolvedValue([
      { ...summary, id: 'old', name: 'Lịch sử', isActive: false, blueprintGroupId: 'mid' },
      { ...summary, id: 'mid', name: 'Giữa kỳ', version: 2, blueprintGroupId: 'mid' },
      { ...summary, id: 'final', name: 'Cuối kỳ', blueprintGroupId: 'final' },
      { ...summary, id: 'retake', name: 'Thi lại', blueprintGroupId: 'retake' },
      { ...summary, id: 'disabled', name: 'Đã tắt', blueprintGroupId: 'disabled', isActive: false },
    ])
    render(<CourseBlueprintList courseId="course-1" courseCode="SWP391" />)
    expect(await screen.findByText('Giữa kỳ')).toBeVisible()
    expect(screen.getByText('Cuối kỳ')).toBeVisible()
    expect(screen.getByText('Thi lại')).toBeVisible()
    expect(screen.queryByText('Lịch sử')).toBeNull()
    expect(screen.queryByText('Đã tắt')).toBeNull()
    fireEvent.click(screen.getByRole('switch'))
    expect(screen.getByText('Đã tắt')).toBeVisible()
    expect(screen.queryByText('Lịch sử')).toBeNull()
    expect(screen.queryByRole('button', { name: /đề mẫu/i })).toBeNull()
  })

  it('keeps five blueprints per page and resets navigation when searching', async () => {
    const items = Array.from({ length: 6 }, (_, index) => ({
      ...makeBlueprint(),
      id: String(index),
      blueprintGroupId: String(index),
      sectionCount: 1,
      name: 'Khung ' + (index + 1),
    }))
    vi.mocked(officialBlueprintService.listVersions).mockResolvedValue(items)
    vi.mocked(officialBlueprintService.getVersion).mockImplementation(
      async (_, id) => items[Number(id)],
    )
    render(<CourseBlueprintList courseId="course-1" courseCode="SWP391" />)
    const list = within(await screen.findByRole('list', { name: 'Danh sách khung đề' }))
    expect(list.getAllByRole('listitem')).toHaveLength(5)
    fireEvent.click(list.getByText('Khung 5'))
    fireEvent.click(await screen.findByRole('button', { name: 'Khung đề sau' }))
    expect(list.getByText('Khung 6')).toBeVisible()
    expect(list.getAllByRole('listitem')).toHaveLength(1)
    const search = screen.getByRole('searchbox')
    fireEvent.change(search, { target: { value: 'khung 2' } })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(list.getByText('Khung 2')).toBeVisible()
    fireEvent.change(search, { target: { value: '' } })
    expect(list.getByText('Khung 1')).toBeVisible()
  })

  it('switches versions within a blueprint, navigates by group and confirms deactivation', async () => {
    const summary = { ...makeBlueprint(), sectionCount: 1, blueprintGroupId: 'a' }
    const active = { ...summary, id: 'a2', name: 'A', version: 2 }
    const base = summary.sections[0]
    const old = {
      ...summary,
      id: 'a1',
      name: 'A cũ',
      isActive: false,
      sectionCount: 2,
      sections: [
        {
          ...base,
          id: 'sec-2',
          title: 'Phần 2: Ứng dụng',
          durationMinutes: 12,
          orderIndex: 2,
          slots: [makeBlueprintSlot(2, { sectionId: 'sec-2', maxPoints: 6 })],
        },
        { ...base, durationMinutes: 8, slots: [makeBlueprintSlot(1, { maxPoints: 4 })] },
      ],
    }
    const next = { ...summary, id: 'b', name: 'B', blueprintGroupId: 'b' }
    const items = [active, old, next]
    vi.mocked(officialBlueprintService.listVersions).mockResolvedValue(items)
    vi.mocked(officialBlueprintService.getVersion).mockImplementation(async (_, id) =>
      items.find((item) => item.id === id)!,
    )
    vi.mocked(officialBlueprintService.deactivateVersion).mockResolvedValue(undefined)
    render(<CourseBlueprintList courseId="course-1" courseCode="SWP391" />)
    fireEvent.click(await screen.findByText('A'))
    const drawer = await screen.findByRole('dialog', { name: 'A' })
    expect(drawer).not.toHaveAttribute('aria-modal', 'true')
    const structure = await within(drawer).findByRole('region', { name: 'Cấu trúc khung đề' })
    expect(within(structure).getByText('Câu 1')).toBeVisible()
    expect(within(structure).getByText('10.00 đ')).toBeVisible()
    expect(within(structure).getAllByText('5.00 đ')).toHaveLength(2)
    expect(structure.querySelector('details')).toBeNull()
    expect(within(structure).queryByRole('tablist')).toBeNull()
    expect(within(structure).queryByText('Quy định chi tiết')).toBeNull()
    expect(within(structure).getAllByText('Trả lời')).toHaveLength(2)
    expect(within(structure).getAllByText('Phương thức chấm')).toHaveLength(2)
    fireEvent.click(within(drawer).getByRole('button', { name: 'Xem phiên bản' }))
    fireEvent.click(await screen.findByRole('option', { name: 'Phiên bản 1' }))
    expect(await screen.findByRole('dialog', { name: 'A cũ' })).toBeVisible()
    const tabs = within(
      await within(drawer).findByRole('tablist', { name: 'Các phần trong khung đề' }),
    )
    const first = tabs.getByRole('tab', { name: /Phần 1.*4.00 đ/ })
    expect(first).toHaveAttribute('aria-selected', 'true')
    expect(within(drawer).getByRole('heading', { name: 'Nền tảng' })).toBeVisible()
    expect(within(drawer).queryByText('Câu 2')).toBeNull()
    fireEvent.click(tabs.getByRole('tab', { name: /Phần 2.*6.00 đ/ }))
    expect(within(drawer).getByText('Câu 2')).toBeVisible()
    expect(within(drawer).queryByText('Câu 1')).toBeNull()
    expect(within(drawer).getByRole('heading', { name: 'Ứng dụng' })).toBeVisible()
    expect(within(drawer).queryByRole('button', { name: 'Chỉnh sửa' })).toBeNull()
    fireEvent.click(within(drawer).getByRole('button', { name: 'Khung đề sau' }))
    expect(await screen.findByRole('dialog', { name: 'B' })).toBeVisible()
    expect(within(drawer).queryByRole('button', { name: 'Xem phiên bản' })).toBeNull()
    fireEvent.click(within(drawer).getByRole('button', { name: 'Ngừng sử dụng' }))
    expect(officialBlueprintService.deactivateVersion).not.toHaveBeenCalled()
    const confirm = await screen.findByRole('alertdialog')
    fireEvent.click(within(confirm).getByRole('button', { name: 'Ngừng sử dụng' }))
    await waitFor(() =>
      expect(officialBlueprintService.deactivateVersion).toHaveBeenCalledWith('course-1', 'b'),
    )
  })

  it('opens the course editor without a second header and protects unsaved questions', async () => {
    vi.mocked(courseQuestionTypeService.list).mockResolvedValue([sampleQuestionType])
    vi.mocked(officialBlueprintService.listVersions).mockResolvedValue([])
    render(<CourseBlueprintList courseId="course-1" courseCode="SWP391" />)
    fireEvent.click(screen.getByRole('button', { name: 'Tạo khung đề' }))
    const form = within(await screen.findByRole('dialog', { name: 'Tạo khung đề' }))
    const title = await form.findByLabelText('Tên Phần 1')
    expect(form.getByLabelText('Tên khung đề *')).toHaveAttribute(
      'placeholder',
      'Ví dụ: Khung đề vấn đáp cuối kỳ',
    )
    expect(form.queryByText('Khung đề thi')).toBeNull()
    expect(form.queryByText(/Lịch sử phiên bản/)).toBeNull()
    fireEvent.click(form.getByRole('button', { name: 'Tiếp tục' }))
    expect(form.getByRole('alert')).toHaveTextContent(/Nhập tên phần/)
    expect(title).toHaveAccessibleDescription('Nhập tên phần, tối đa 150 ký tự.')
    expect(form.queryByRole('button', { name: 'Sửa ngay' })).toBeNull()
    expect(title).toBeVisible()
    fireEvent.change(title, { target: { value: 'Kiến thức cơ bản' } })
    expect(title).toBeVisible()
    expect(form.getByLabelText('Điểm *')).not.toBeVisible()
    fireEvent.click(form.getByRole('button', { name: 'Tiếp tục' }))
    expect(title).not.toBeVisible()
    expect(form.getByLabelText('Điểm *')).toBeVisible()
    expect(form.queryByText('Thiết lập nâng cao')).toBeNull()
    fireEvent.click(form.getByRole('button', { name: 'Thu gọn phần 1' }))
    expect(form.getByLabelText('Điểm *')).toBeVisible()
    fireEvent.click(form.getByRole('button', { name: 'Mở rộng phần 1' }))
    fireEvent.click(form.getByRole('button', { name: 'Về phần 1' }))
    expect(title).toBeVisible()
    expect(title).toHaveValue('Kiến thức cơ bản')
    fireEvent.click(form.getByRole('button', { name: 'Tiếp tục' }))
    fireEvent.click(form.getByRole('button', { name: 'Thêm câu 2' }))
    expect(form.getAllByLabelText('Điểm *')).toHaveLength(2)
    const [first, second] = form.getAllByLabelText('Điểm *')
    expect(first).not.toBeVisible()
    expect(second).toBeVisible()
    fireEvent.change(second, { target: { value: '0' } })
    fireEvent.click(form.getByRole('button', { name: 'Thêm câu 3' }))
    expect(form.getByRole('alert')).toHaveTextContent(/Nhập từ 0.01 đến 10 điểm/)
    expect(form.getAllByLabelText('Điểm *')).toHaveLength(2)
    fireEvent.click(form.getByRole('button', { name: /Thông tin phần/ }))
    expect(second).toBeVisible()
    fireEvent.change(second, { target: { value: '4.5' } })
    fireEvent.click(form.getByRole('button', { name: 'Câu 1' }))
    expect(first).toBeVisible()
    expect(second).not.toBeVisible()
    fireEvent.click(form.getByRole('button', { name: 'Câu 2' }))
    expect(second).toBeVisible()
    expect(second).toHaveValue(4.5)
    fireEvent.click(form.getByRole('button', { name: 'Xóa vị trí 2 của Phần 1' }))
    const confirm = await screen.findByRole('alertdialog')
    fireEvent.click(within(confirm).getByRole('button', { name: 'Hủy' }))
    expect(form.getAllByLabelText('Điểm *')).toHaveLength(2)
    fireEvent.click(form.getByRole('button', { name: 'Hủy' }))
    fireEvent.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Tiếp tục sửa' }),
    )
    expect(title).toHaveValue('Kiến thức cơ bản')
    expect(officialBlueprintService.save).not.toHaveBeenCalled()
  })

  it('OfficialBlueprintEditorPanel enforces BE bounds (section title<=150, totalSlots<=20, totalDuration<=180)', async () => {
    vi.mocked(courseQuestionTypeService.list).mockResolvedValue([sampleQuestionType])
    vi.mocked(officialBlueprintService.listVersions).mockResolvedValue([])
    vi.mocked(officialBlueprintService.getActive).mockResolvedValue({
      hasBlueprint: true,
      blueprint: makeBlueprint({
        sections: [
          {
            id: 'sec-1',
            orderIndex: 1,
            title: 'Phần 1',
            description: null,
            durationMinutes: 100,
            slots: [makeBlueprintSlot(1, { maxPoints: 5 })],
          },
          {
            id: 'sec-2',
            orderIndex: 2,
            title: 'Phần 2',
            description: null,
            durationMinutes: 90,
            slots: [makeBlueprintSlot(2, { sectionId: 'sec-2', maxPoints: 5 })],
          },
        ],
      }),
    })

    const { unmount } = render(
      <OfficialBlueprintEditorPanel courseId="course-1" courseCode="SWP391" />,
    )
    expect(await screen.findByText(/Tổng điểm: 10\.0 \/ 10đ/)).toBeInTheDocument()

    const saveBtn = screen.getByRole('button', { name: /Lưu khung đề/i })

    expect(screen.queryByLabelText(/Số bộ đề mục tiêu/i)).not.toBeInTheDocument()
    const sec1Title = screen.getByLabelText(/Tên Phần 1/i) as HTMLInputElement
    expect(sec1Title.maxLength).toBe(150)
    fireEvent.change(sec1Title, { target: { value: 'P'.repeat(151) } })
    fireEvent.click(saveBtn)
    expect(await screen.findByText('Nhập tên phần, tối đa 150 ký tự.')).toBeInTheDocument()
    expect(officialBlueprintService.save).not.toHaveBeenCalled()

    // Restore valid title -> 3. sum of section durations = 190 > 180
    fireEvent.change(sec1Title, { target: { value: 'Phần 1 hợp lệ' } })
    fireEvent.click(saveBtn)
    expect(
      await screen.findByText(
        'Tổng thời lượng tất cả các Phần phải từ 1 đến 180 phút (hiện tại: 190 phút).',
      ),
    ).toBeInTheDocument()
    expect(officialBlueprintService.save).not.toHaveBeenCalled()
    unmount()

    // 4. 21 Phần, mỗi Phần đúng một Slot; tổng 19 * 0.50 + 2 * 0.25 = 10.00.
    const twentyOneSections = Array.from({ length: 21 }, (_, idx) => ({
      id: `sec-${idx + 1}`,
      orderIndex: idx + 1,
      title: `Phần ${idx + 1}`,
      description: null,
      durationMinutes: 1,
      slots: [
        makeBlueprintSlot(idx + 1, {
          sectionId: `sec-${idx + 1}`,
          slotOrderInSection: 1,
          maxPoints: idx < 19 ? 0.5 : 0.25,
        }),
      ],
    }))
    vi.mocked(officialBlueprintService.getActive).mockResolvedValue({
      hasBlueprint: true,
      blueprint: makeBlueprint({
        totalQuestions: 21,
        sections: twentyOneSections,
      }),
    })

    render(<OfficialBlueprintEditorPanel courseId="course-1" courseCode="SWP391" />)
    expect(await screen.findByText(/21\/20 câu/)).toBeInTheDocument()
    // Avoid computing the accessible name of every control in the 21-section fixture.
    const submit = screen.getByText('Lưu khung đề', { selector: 'button[type="submit"]' })
    expect(submit).toBeVisible()
    fireEvent.click(submit)
    expect(
      await screen.findByText(
        'Tổng số câu hỏi toàn Khung đề phải từ 1 đến 20 câu (hiện tại: 21 câu).',
      ),
    ).toBeInTheDocument()
    expect(officialBlueprintService.save).not.toHaveBeenCalled()
  }, 45_000)

  it('OfficialBlueprintEditorPanel keeps version history accessible with 0 question types and handles bloomLevel=null without React warnings', async () => {
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const consoleWarnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})

    // Part A: 0 active question types -> Lịch sử phiên bản still opens cleanly
    vi.mocked(courseQuestionTypeService.list).mockResolvedValue([])
    vi.mocked(officialBlueprintService.getActive).mockResolvedValue({
      hasBlueprint: false,
      blueprint: null,
    })
    vi.mocked(officialBlueprintService.listVersions).mockResolvedValue([
      {
        id: 'bp-old',
        courseId: 'course-1',
        name: 'Khung đề kỳ trước',
        version: 1,
        parentStructureId: null,
        totalQuestions: 2,
        durationMinutes: 20,
        sectionCount: 1,
        requiredSetCount: 5,
        isActive: false,
        isReferenced: true,
        createdAt: '2026-09-01T00:00:00Z',
      },
    ])
    vi.mocked(officialBlueprintService.getVersion).mockResolvedValue(
      makeBlueprint({
        id: 'bp-old',
        name: 'Khung đề kỳ trước',
        sections: [
          {
            id: 'sec-old',
            orderIndex: 1,
            title: 'Phần cũ',
            description: 'Ghi chú phần cũ',
            durationMinutes: 20,
            slots: [
              makeBlueprintSlot(1, { bloomLevel: null, cloId: null, cloCode: null, maxPoints: 10 }),
            ],
          },
        ],
      }),
    )

    const { unmount } = render(
      <OfficialBlueprintEditorPanel courseId="course-1" courseCode="SWP391" />,
    )
    expect(
      await screen.findByText('Cần tạo Loại câu hỏi trước khi thiết lập Khung đề thi thật'),
    ).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /Lịch sử phiên bản \(1\)/ }))
    expect(await screen.findByText(/v1 · Khung đề kỳ trước/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Xem chi tiết/ }))
    const previewDialog = await screen.findByRole('dialog', {
      name: /Khung đề v1: Khung đề kỳ trước/,
    })
    expect(within(previewDialog).queryByText(/Mức Bloom linh hoạt/)).toBeNull()
    expect(within(previewDialog).queryByText(/Bất kỳ CLO/)).toBeNull()
    expect(within(previewDialog).getByText('Chỉ ghi âm')).toBeInTheDocument()
    unmount()

    // Part B: bloomLevel: null in active blueprint selects "" ("Không cố định") & saves as null
    vi.mocked(courseQuestionTypeService.list).mockResolvedValue([sampleQuestionType])
    vi.mocked(officialBlueprintService.getActive).mockResolvedValue({
      hasBlueprint: true,
      blueprint: makeBlueprint({
        isReferenced: true,
        sections: [
          {
            id: 'sec-1',
            orderIndex: 1,
            title: 'Phần 1',
            description: null,
            durationMinutes: 10,
            slots: [makeBlueprintSlot(1, { bloomLevel: null, maxPoints: 5 })],
          },
          {
            id: 'sec-2',
            orderIndex: 2,
            title: 'Phần 2',
            description: null,
            durationMinutes: 10,
            slots: [
              makeBlueprintSlot(2, {
                sectionId: 'sec-2',
                slotOrderInSection: 1,
                bloomLevel: 'Analyze',
                maxPoints: 5,
              }),
            ],
          },
        ],
      }),
    })
    vi.mocked(officialBlueprintService.save).mockResolvedValue({
      blueprint: makeBlueprint(),
      createdNewVersion: false,
      previousStructureId: null,
    })

    render(<OfficialBlueprintEditorPanel courseId="course-1" courseCode="SWP391" />)
    expect(await screen.findByText(/Tổng điểm: 10\.0 \/ 10đ/)).toBeInTheDocument()

    const bloomSelects = screen.getAllByLabelText('Mức Bloom')
    expect(bloomSelects[0]).toHaveTextContent('Không cố định')
    expect(bloomSelects[1]).toHaveTextContent('Analyze')

    const saveButton = screen.getByRole('button', { name: /Lưu khung đề/i })
    expect(screen.queryByText(/Khung đề này đã được sử dụng/)).toBeNull()
    fireEvent.click(saveButton)
    const warning = await screen.findByRole('alertdialog', { name: 'Tạo phiên bản mới?' })
    fireEvent.click(within(warning).getByRole('button', { name: 'Hủy' }))
    expect(officialBlueprintService.save).not.toHaveBeenCalled()
    fireEvent.click(saveButton)
    fireEvent.click(await screen.findByRole('button', { name: 'Lưu phiên bản mới' }))
    await waitFor(() =>
      expect(officialBlueprintService.save).toHaveBeenCalledWith(
        'course-1',
        expect.objectContaining({
          sections: [
            expect.objectContaining({
              slots: [expect.objectContaining({ slotOrderInSection: 1, bloomLevel: null })],
            }),
            expect.objectContaining({
              slots: [expect.objectContaining({ slotOrderInSection: 1, bloomLevel: 'Analyze' })],
            }),
          ],
        }),
      ),
    )

    expect(consoleErrorSpy).not.toHaveBeenCalled()
    expect(consoleWarnSpy).not.toHaveBeenCalled()
    consoleErrorSpy.mockRestore()
    consoleWarnSpy.mockRestore()
  })

  it('ExamBankDeliverySelector excludes sample sets, prunes newly-locked selectedIds on refresh, and clamps pageNumber > totalPages', async () => {
    vi.mocked(examSetBankService.list)
      // Initial page 1 (totalPages=2): includes a sample set and a selectable official set
      .mockResolvedValueOnce({
        items: [
          makeBankItem('sample-1', { setCode: 'MAU-SWP391', isSampleSet: true }),
          makeBankItem('set-1', { setCode: 'SWP391-01', usedInCurrentSemester: false }),
        ],
        totalCount: 14,
        pageNumber: 1,
        pageSize: 12,
        totalPages: 2,
      })
      // Refresh on page 1: set-1 just became usedInCurrentSemester: true -> must prune from selectedIds
      .mockResolvedValueOnce({
        items: [
          makeBankItem('set-1', {
            setCode: 'SWP391-01',
            usedInCurrentSemester: true,
            currentSemesterSessionTitle: 'SWP391 FE',
          }),
        ],
        totalCount: 14,
        pageNumber: 1,
        pageSize: 12,
        totalPages: 2,
      })
      // Navigate to page 2 -> BE returns totalPages=1 -> selector must clamp back to page 1
      .mockResolvedValueOnce({
        items: [],
        totalCount: 1,
        pageNumber: 2,
        pageSize: 12,
        totalPages: 1,
      })
      // Automatic clamped reload at page 1
      .mockResolvedValueOnce({
        items: [makeBankItem('set-2', { setCode: 'SWP391-02' })],
        totalCount: 1,
        pageNumber: 1,
        pageSize: 12,
        totalPages: 1,
      })

    render(
      <ExamBankDeliverySelector
        preparation={makePreparation()}
        onClose={vi.fn()}
        onDelivered={vi.fn()}
      />,
    )

    const set1Checkbox = await screen.findByRole('checkbox', {
      name: /Chọn bàn giao bộ đề SWP391-01/,
    })
    // Sample set is excluded from selectable bank list
    expect(screen.queryByText('MAU-SWP391')).toBeNull()
    expect(screen.queryByRole('checkbox', { name: /MAU-SWP391/ })).toBeNull()

    // Eligible set-1 is auto-preselected on mount -> count is already 1
    expect(set1Checkbox).toBeChecked()
    expect(screen.getByRole('button', { name: 'Bàn giao 1 bộ đề đã chọn' })).toBeDisabled()

    // Click refresh -> set-1 is now locked in current semester -> selectedIds auto-pruned to 0
    fireEvent.click(screen.getByRole('button', { name: /Làm mới/i }))
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Bàn giao 0 bộ đề đã chọn' })).toBeDisabled(),
    )
    expect(screen.getByRole('checkbox', { name: /Chọn bàn giao bộ đề SWP391-01/ })).toBeDisabled()

    // Go to page 2 when totalPages shrinks to 1 -> auto-clamps and reloads page 1
    fireEvent.click(screen.getByRole('button', { name: 'Trang 2' }))
    expect(await screen.findByText('SWP391-02')).toBeInTheDocument()
    expect(examSetBankService.list).toHaveBeenLastCalledWith(
      'course-1',
      expect.objectContaining({ pageNumber: 1 }),
      expect.any(AbortSignal),
    )
  })

  it('uses the private source for edits but keeps a bank copy read-only', () => {
    const q = makePaper('copy').questions[0]
    expect(savedQuestion(q).id).toBe(q.questionId)
    const linked = { ...q, sourceQuestionId: 'source' }
    expect(savedQuestion(linked).id).toBe('source')
    expect(savedQuestion({ ...linked, isBankQuestion: true })).toMatchObject({
      id: q.questionId,
      origin: 'bank',
    })
  })

  it('explains the FE and RE source conflict', () => {
    expect(preparationError({ response: { data: { errorCode: 'FE_RE_QUESTION_CONFLICT' } } }))
      .toContain('FE và RE')
  })

  it('ExamPreparationDetailPage counts v3 OFFICIAL sets in handedOverSets under "Đã bàn giao" and skips /similarity when viewing a Sample Set', async () => {
    const bankHandedOverPaper = makePaper('bank-01', {
      setCode: 'SWP391-BANK-01',
      status: 'OFFICIAL',
      assignmentId: null,
      handedOverAt: null,
    })
    const remainingOfficialPaper = makePaper('official-02', {
      setCode: 'SWP391-NEW-02',
      status: 'OFFICIAL',
      assignmentId: 'assign-1',
    })
    const prep = makePreparation({
      requiredSetCount: 2,
      approvedSetCount: 2,
      handedOverSetCount: 1,
      handedOverAt: '2026-12-01T10:00:00Z',
      handedOverSets: [
        {
          sessionSetId: 'ss-1',
          examSetId: 'bank-01',
          setCode: 'SWP391-BANK-01',
          structureId: 'bp-v1',
          structureVersion: 1,
          sourceType: 'FROM_BANK',
          handedOverAt: '2026-12-01T10:00:00Z',
          ticketCount: 0,
          canRevoke: true,
        },
      ],
      assignments: [
        {
          id: 'assign-1',
          lecturerId: 'lec-2',
          lecturerName: 'Trần Giảng Viên',
          structureId: 'bp-old',
          setCount: 4,
          deadline: '2025-12-30T10:00:00Z',
          notes: null,
          assignedAt: '2026-12-01T00:00:00Z',
          blueprint: {
            name: 'Khung đề SWP391',
            totalQuestions: 2,
            durationMinutes: 20,
            easyCount: 1,
            mediumCount: 1,
            hardCount: 0,
            cloIds: [],
          },
          draft: 1,
          pending: 1,
          needsRevision: 0,
          rejected: 0,
          approved: 1,
          handedOver: 0,
        },
      ],
    })

    vi.mocked(examPreparationService.list).mockResolvedValue([prep])
    vi.mocked(examPreparationService.papers).mockResolvedValue([
      bankHandedOverPaper,
      remainingOfficialPaper,
    ])
    vi.mocked(examPreparationService.blueprint).mockResolvedValue({
      id: 'bp-v1',
      name: 'Khung đề SWP391',
      totalQuestions: 2,
      durationMinutes: 20,
      easyCount: 1,
      mediumCount: 1,
      hardCount: 0,
      cloIds: [],
    })
    vi.mocked(officialBlueprintService.getVersion).mockResolvedValue(makeBlueprint())
    vi.mocked(officialExamService.getSessions).mockResolvedValue([
      {
        id: 'session-1',
        courseId: 'course-1',
        semesterId: 'sem-1',
        title: 'Kỳ thi SWP391 FE',
        examDate: '2099-12-31',
        examAttemptType: 'FE',
        hasFollowUp: false,
        maxFollowUpQuestions: 0,
        examInputMode: 'VoiceOnly',
        transcriptBufferSeconds: 0,
        status: 'scheduled',
      },
    ])

    const { unmount } = render(
      <MemoryRouter initialEntries={['/department-head/exam-structures/session-1']}>
        <Routes>
          <Route
            path="/department-head/exam-structures/:sessionId"
            element={<ExamPreparationDetailPage />}
          />
        </Routes>
      </MemoryRouter>,
    )

    fireEvent.click(await screen.findByRole('tab', { name: /^Tất cả/ }))
    const bankRow = await screen.findByRole('button', { name: 'Xem bộ đề SWP391-BANK-01' })
    expect(within(bankRow).getByText(/^\d+ câu$/)).toBeVisible()
    expect(within(bankRow).getByText('Xem đề')).toBeVisible()
    // Bank handed-over set must NOT display false "Chưa gắn phân công" chip
    expect(screen.queryByText('Chưa gắn phân công')).toBeNull()
    expect(screen.getByText('Bộ đề từ Ngân hàng môn')).toBeInTheDocument()

    // Status tab "Đã bàn giao" counts the v3 OFFICIAL set in handedOverSets (= 1)
    const handedOverTab = screen.getByRole('tab', { name: /^Đã bàn giao/ })
    expect(within(handedOverTab).getByText('1')).toBeInTheDocument()
    const approvedTab = screen.getByRole('tab', { name: /^Đã duyệt/ })
    expect(within(approvedTab).getByText('1')).toBeInTheDocument()

    // Delivery CTA accounts for 1 already handed over -> needs 1 more (1/1)
    expect(screen.queryByRole('button', { name: 'Thu hồi đề' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Bàn giao (1/1)' })).not.toBeDisabled()

    fireEvent.click(screen.getByRole('button', { name: 'Xem khung đề' }))
    const preview = within(await screen.findByRole('dialog', { name: 'Xem khung đề' }))
    expect(preview.queryByRole('button', { name: 'Chọn khung đề' })).toBeNull()
    expect(preview.queryByRole('link', { name: /Chỉnh sửa tại/ })).toBeNull()
    expect(preview.queryByText(/thu hồi/i)).toBeNull()
    fireEvent.click(preview.getByRole('button', { name: 'Đóng' }))

    // Switching to "Đã bàn giao" tab shows SWP391-BANK-01 and hides SWP391-NEW-02
    fireEvent.click(handedOverTab)
    const checkbox = within(bankRow).getByRole('checkbox')
    expect(screen.getByRole('button', { name: 'Thu hồi' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'Chọn tất cả' }))
    expect(checkbox).toBeChecked()
    fireEvent.click(screen.getByRole('button', { name: 'Bỏ chọn' }))
    expect(checkbox).not.toBeChecked()
    fireEvent.click(checkbox)
    const revoke = screen.getByRole('button', { name: 'Thu hồi 1 bộ đề' })
    expect(revoke).toBeEnabled()
    fireEvent.click(revoke)
    const dialog = await screen.findByRole('dialog', { name: /Thu hồi đề/ })
    expect(dialog).toHaveTextContent('SWP391-BANK-01')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Đóng' }))
    expect(screen.getByRole('button', { name: 'Xem bộ đề SWP391-BANK-01' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Xem bộ đề SWP391-NEW-02' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Bàn giao bổ sung từ kho' })).toBeNull()
    expect(screen.getByRole('progressbar', { name: 'Tiến độ chuẩn bị đề' })).toHaveAttribute('value', '1')
    fireEvent.click(screen.getByRole('tab', { name: /^Phân công/ }))
    fireEvent.click(await screen.findByRole('button', { name: 'Chốt 2 đề đã nộp' }))
    expect(examPreparationService.updateAssignment).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Chốt phân công' }))
    await waitFor(() => expect(examPreparationService.updateAssignment).toHaveBeenCalledWith(
      'assign-1', { setCount: 2, deadline: '2025-12-30T10:00:00Z', notes: null },
    ))
    fireEvent.click(await screen.findByRole('tab', { name: /^Bộ đề/ }))
    fireEvent.click(await screen.findByRole('tab', { name: /^Đã bàn giao/ }))
    fireEvent.click(await screen.findByRole('button', { name: 'Xem bộ đề SWP391-BANK-01' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Thu hồi đề' }))
    expect(await screen.findByRole('dialog', { name: /Thu hồi đề/ })).toHaveTextContent('SWP391-BANK-01')
    unmount()

    // Isolate the sample from the official paper opened above.
    vi.mocked(examPreparationService.similarity).mockClear()
    // Opening a Sample Set from CourseExamSetBankPanel MUST NOT call /similarity
    const samplePaper = makePaper('sample-99', {
      setCode: 'MAU-SWP391-99',
      status: 'SUBMITTED_FOR_REVIEW',
      isSampleSet: true,
    })
    vi.mocked(officialBlueprintService.listVersions).mockResolvedValue([
      {
        id: 'bp-v1',
        courseId: 'course-1',
        name: 'Khung đề SWP391',
        version: 1,
        parentStructureId: null,
        totalQuestions: 2,
        durationMinutes: 20,
        sectionCount: 1,
        requiredSetCount: 5,
        isActive: true,
        isReferenced: true,
        createdAt: '2026-12-01T00:00:00Z',
      },
    ])
    vi.mocked(examSetBankService.list).mockResolvedValue({
      items: [
        makeBankItem('sample-99', {
          setCode: 'MAU-SWP391-99',
          status: 'SUBMITTED_FOR_REVIEW',
          isSampleSet: true,
        }),
      ],
      totalCount: 1,
      pageNumber: 1,
      pageSize: 12,
      totalPages: 1,
    })
    vi.mocked(examPreparationService.paperById).mockResolvedValue(samplePaper)

    render(<CourseExamSetBankPanel courseId="course-1" courseCode="SWP391" />)
    await waitFor(() => expect(examSetBankService.list).toHaveBeenCalled())
    expect(screen.queryByText('MAU-SWP391-99')).toBeNull()
    expect(examPreparationService.similarity).not.toHaveBeenCalled()
  })

  it('groups independent papers across pages and keeps only approved papers in the library', async () => {
    vi.mocked(officialBlueprintService.listVersions).mockResolvedValue([])
    vi.mocked(examSetBankService.listAuthoringAssignments).mockResolvedValue([])
    vi.mocked(examSetBankService.list).mockImplementation(async (_, params) => {
      const pageNumber = params?.pageNumber ?? 1
      const shared = { submissionBatchId: 'batch', status: 'SUBMITTED_FOR_REVIEW' }
      const items = pageNumber === 1
        ? [makeBankItem('one', shared), makeBankItem('session', { ...shared, assignmentId: 'shift', isSessionAssignment: true })]
        : [makeBankItem('two', shared), makeBankItem('ready',{usedInCurrentSemester:true})]
      return { items, pageNumber, totalCount: 4, pageSize: 2, totalPages: 2 }
    })
    render(<CourseExamSetBankPanel courseId="course-1" courseCode="SWP391" />)
    fireEvent.click(await screen.findByRole('tab', { name: /Chờ duyệt/ }))
    fireEvent.click(await screen.findByRole('button', { name: 'Chi tiết' }))
    expect(screen.getByText('SET-one')).toBeInTheDocument()
    expect(screen.getByText('SET-two')).toBeInTheDocument()
    expect(screen.queryByText('SET-session')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Ngân hàng đề' }))
    fireEvent.click(screen.getByRole('tab', { name: /Kho đề đã duyệt/ }))
    expect(screen.getByText('SET-ready')).toBeInTheDocument()
    expect(screen.queryByText('SET-two')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Lọc kho kỳ sau' })).toBeNull()
    const toggle = screen.getByRole('switch', { name: 'Chưa sử dụng' })
    fireEvent.click(toggle)
    expect(screen.queryByText('SET-ready')).toBeNull()
    fireEvent.click(toggle)
    expect(screen.getByText('SET-ready')).toBeInTheDocument()
  })

  it('Wave 2A: CourseExamSetBankPanel lists/edits/deletes proactive bank assignments, supports filtered empty state reset, and excludes drafts from the approved library', async () => {
    vi.mocked(officialBlueprintService.listVersions).mockResolvedValue([
      {
        id: 'bp-v1',
        courseId: 'course-1',
        name: 'Khung đề SWP391',
        version: 1,
        parentStructureId: null,
        totalQuestions: 2,
        durationMinutes: 20,
        sectionCount: 1,
        requiredSetCount: 5,
        isActive: true,
        isReferenced: false,
        createdAt: '2026-12-01T00:00:00Z',
      },
    ])
    vi.mocked(examSetBankService.listAuthoringAssignments).mockResolvedValue([
      {
        id: 'bank-assign-1',
        courseId: 'course-1',
        sessionId: null,
        sessionTitle: null,
        isBankAssignment: true,
        structureId: 'bp-v1',
        structureName: 'Khung đề SWP391',
        structureVersion: 1,
        lecturerId: 'lec-1',
        lecturerName: 'GV Nguyễn Văn Kho',
        assignedBy: 'head-1',
        setCount: 3,
        deadline: '2099-12-20T10:00:00Z',
        notes: 'Soạn bổ sung đầu kỳ',
        assignedAt: '2026-12-01T00:00:00Z',
        draft: 0,
        pending: 0,
        needsRevision: 0,
        rejected: 0,
        approved: 0,
      },
    ])
    vi.mocked(examSetBankService.list).mockImplementation(async () => {
      return {
        items: [
          makeBankItem('official-01', { setCode: 'SWP391-APPROVED-01', status: 'OFFICIAL', usedInCurrentSemester: true }),
          makeBankItem('draft-01', {
            setCode: 'SWP391-DRAFT-01',
            status: 'DRAFT',
          }),
        ],
        totalCount: 1,
        pageNumber: 1,
        pageSize: 10,
        totalPages: 1,
      }
    })
    vi.mocked(examPreparationService.paperById).mockResolvedValue(
      makePaper('draft-01', { setCode: 'SWP391-DRAFT-01', status: 'DRAFT' }),
    )
    vi.mocked(examPreparationService.updateAssignment).mockResolvedValue({ id: 'bank-assign-1' })
    vi.mocked(examPreparationService.deleteAssignment).mockResolvedValue(undefined)

    render(<CourseExamSetBankPanel courseId="course-1" courseCode="SWP391" />)

    expect(await screen.findByRole('tab', { name: /Bổ sung kho đề/, selected: true })).toBeVisible()
    expect(screen.getByRole('tab', { name: /Đã giao/, selected: true })).toBeVisible()
    fireEvent.click(screen.getByRole('tab', { name: /Kho đề đã duyệt/ }))
    expect(await screen.findByText('SWP391-APPROVED-01')).toBeInTheDocument()
    expect(screen.queryByText('SWP391-DRAFT-01')).toBeNull()
    fireEvent.click(screen.getByRole('tab', {name:/Bổ sung kho đề/}))
    expect(screen.getByRole('tab', { name: /Đã giao/, selected: true })).toBeVisible()
    expect(await screen.findByText('GV Nguyễn Văn Kho')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button',{name:'Chi tiết'}))
    expect(screen.getByRole('tab', { name: /Chờ duyệt/, selected: true })).toBeVisible()
    expect(screen.getByText('Chưa có bộ đề được gửi duyệt')).toBeInTheDocument()

    // Edit proactive assignment
    fireEvent.click(screen.getByRole('button', { name: 'Sửa phân công kho GV Nguyễn Văn Kho' }))
    const editDialog = await screen.findByRole('dialog', { name: 'Chỉnh sửa phân công soạn kho' })
    fireEvent.change(within(editDialog).getByLabelText(/Số bộ đề được giao/i), {
      target: { value: '5' },
    })
    fireEvent.click(within(editDialog).getByRole('button', { name: 'Lưu thay đổi' }))
    await waitFor(() =>
      expect(examPreparationService.updateAssignment).toHaveBeenCalledWith(
        'bank-assign-1',
        expect.objectContaining({ setCount: 5 }),
      ),
    )

    // Delete unused proactive assignment
    fireEvent.click(screen.getByRole('button', { name: 'Gỡ phân công kho GV Nguyễn Văn Kho' }))
    const deleteDialog = await screen.findByRole('alertdialog')
    fireEvent.click(within(deleteDialog).getByRole('button', { name: 'Gỡ phân công' }))
    await waitFor(() =>
      expect(examPreparationService.deleteAssignment).toHaveBeenCalledWith('bank-assign-1'),
    )

    expect(examPreparationService.similarity).not.toHaveBeenCalled()
    fireEvent.click(await screen.findByRole('tab',{name:/Kho đề đã duyệt/}))

    expect(screen.queryByLabelText('Tìm mã bộ đề trong ngân hàng')).toBeNull()
    fireEvent.click(screen.getByRole('switch', { name: 'Chưa sử dụng' }))
    expect(await screen.findByText('Không tìm thấy bộ đề phù hợp bộ lọc')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Xóa bộ lọc' })).toBeNull()
    fireEvent.click(screen.getByRole('switch', { name: 'Chưa sử dụng' }))
    expect(await screen.findByText('SWP391-APPROVED-01')).toBeInTheDocument()
  })

  it('Wave 2A: ExamPreparationDetailPage unlocks OFFICIAL sample paper edit, syncs READY_FOR_HANDOVER with bank selector, and avoids duplicate Phần prefix', async () => {
    const samplePaper = makePaper('sample-official', {
      setCode: 'MAU-SWP391',
      status: 'OFFICIAL',
      isSampleSet: true,
    })
    const prep = makePreparation({
      status: 'READY_FOR_HANDOVER',
      requiredSetCount: 2,
      approvedSetCount: 2,
      handedOverSetCount: 0,
      handedOverSets: [],
    })
    vi.mocked(examPreparationService.list).mockResolvedValue([prep])
    vi.mocked(examPreparationService.papers).mockResolvedValue([samplePaper])
    vi.mocked(examPreparationService.blueprint).mockResolvedValue({
      id: 'bp-v1',
      name: 'Khung đề SWP391',
      totalQuestions: 2,
      durationMinutes: 20,
      easyCount: 1,
      mediumCount: 1,
      hardCount: 0,
      cloIds: [],
    })
    vi.mocked(officialBlueprintService.getVersion).mockResolvedValue(
      makeBlueprint({
        sections: [
          {
            id: 'sec-1',
            orderIndex: 1,
            title: 'Phần 1: Nền tảng',
            description: null,
            durationMinutes: 20,
            slots: [makeBlueprintSlot(1, { maxPoints: 10 })],
          },
        ],
      }),
    )
    vi.mocked(officialExamService.getSessions).mockResolvedValue([
      {
        id: 'session-1',
        courseId: 'course-1',
        semesterId: 'sem-1',
        title: 'Kỳ thi SWP391 FE',
        examDate: '2099-12-31T00:00:00Z',
        examAttemptType: 'FE',
        hasFollowUp: false,
        maxFollowUpQuestions: 0,
        examInputMode: 'VoiceOnly',
        transcriptBufferSeconds: 0,
        status: 'scheduled',
      },
    ])
    vi.mocked(examSetBankService.list).mockResolvedValue({
      items: [makeBankItem('bank-01', { setCode: 'SWP391-BANK-01' })],
      totalCount: 1,
      pageNumber: 1,
      pageSize: 12,
      totalPages: 1,
    })

    render(
      <MemoryRouter initialEntries={['/department-head/exam-structures/session-1']}>
        <Routes>
          <Route
            path="/department-head/exam-structures/:sessionId"
            element={<ExamPreparationDetailPage />}
          />
        </Routes>
      </MemoryRouter>,
    )

    // Primary "Bàn giao" button is NOT disabled when status is READY_FOR_HANDOVER via bank sets
    const deliverBtn = await screen.findByRole('button', { name: 'Bàn giao (2/2)' })
    expect(screen.queryByRole('button', { name: 'Thu hồi đề' })).toBeNull()
    expect(deliverBtn).not.toBeDisabled()
    fireEvent.click(deliverBtn)
    const bankDialog = await screen.findByRole('dialog', {
      name: 'Chọn bộ đề bàn giao',
    })
    fireEvent.click(within(bankDialog).getAllByRole('button', { name: 'Đóng' })[0])

    expect(screen.queryByRole('button', { name: /đề mẫu/i })).toBeNull()

    // Blueprint dialog avoids "Phần 1: Phần 1: Nền tảng"
    fireEvent.click(screen.getByRole('button', { name: 'Xem khung đề' }))
    const bpDialog = await screen.findByRole('dialog', { name: 'Xem khung đề' })
    expect(await within(bpDialog).findByRole('heading', { name: 'Khung đề SWP391' })).toBeVisible()
    expect(within(bpDialog).getByText('Phần 1: Nền tảng')).toBeInTheDocument()
    expect(within(bpDialog).queryByText(/Phần 1:\s*Phần 1:/)).toBeNull()
  })

  it('Wave 2A: CourseQuestionTypesPanel disables delete on canDelete=false; OfficialBlueprintEditorPanel shows legacy notice, caps add at 20, and explains !=10.00 near Save', async () => {
    const blockedQt: CourseQuestionTypeDto = { ...sampleQuestionType, canDelete: false }
    vi.mocked(courseQuestionTypeService.list).mockResolvedValue([blockedQt])

    const { unmount } = render(<CourseQuestionTypesPanel courseId="course-1" courseCode="SWP391" />)
    const deleteBtn = await screen.findByRole('button', {
      name: 'Xóa loại câu hỏi Lý thuyết nền tảng',
    })
    expect(deleteBtn).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'Sửa' }))
    expect(
      within(screen.getByRole('dialog')).getByRole('switch', { name: 'Hoạt động' }),
    ).toBeEnabled()
    unmount()

    // Legacy blueprint with sections: [] shows upgrade banner and helper next to Save when sum != 10.00
    vi.mocked(courseQuestionTypeService.list).mockResolvedValue([sampleQuestionType])
    vi.mocked(officialBlueprintService.listVersions).mockResolvedValue([])
    vi.mocked(officialBlueprintService.getActive).mockResolvedValue({
      hasBlueprint: true,
      blueprint: makeBlueprint({ sections: [] }),
    })

    const { unmount: unmount2 } = render(
      <OfficialBlueprintEditorPanel courseId="course-1" courseCode="SWP391" />,
    )
    expect(
      await screen.findByText(/Khung đề cũ chưa có cấu trúc theo từng Phần/i),
    ).toBeInTheDocument()
    expect(screen.getAllByTitle(/Thời gian dư không được chuyển/)[0]).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Điểm *'), { target: { value: '9' } })
    expect(screen.getByText(/Thiếu 1\.00 đ/i)).toBeInTheDocument()
    unmount2()

    // The cap is based on the total number of slots across sections.
    const slots = Array.from({ length: 20 }, (_, idx) =>
      makeBlueprintSlot(idx + 1, { sectionId: 'sec-1', maxPoints: 0.5 }),
    )
    vi.mocked(officialBlueprintService.getActive).mockResolvedValue({
      hasBlueprint: true,
      blueprint: makeBlueprint({
        totalQuestions: 20,
        sections: [
          {
            id: 'sec-1',
            orderIndex: 1,
            title: 'Phần 1',
            description: null,
            durationMinutes: 20,
            slots,
          },
        ],
      }),
    })
    render(<OfficialBlueprintEditorPanel courseId="course-1" courseCode="SWP391" />)
    expect(await screen.findByText(/20\/20 câu/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Thêm vị trí câu hỏi vào Phần 1$/i })).toBeDisabled()
    expect(screen.getByRole('button', { name: /Thêm phần/i })).toBeDisabled()
  }, 30_000)

  it('ExamBankDeliverySelector disables and badges sets whose structureId mismatches the preparation blueprint', async () => {
    vi.mocked(examSetBankService.list).mockResolvedValue({
      items: [
        makeBankItem('set-match', {
          setCode: 'SWP391-V1',
          structureId: 'bp-v1',
          structureVersion: 1,
        }),
        makeBankItem('set-mismatch', {
          setCode: 'SWP391-V2',
          structureId: 'bp-v2',
          structureVersion: 2,
        }),
      ],
      totalCount: 2,
      pageNumber: 1,
      pageSize: 12,
      totalPages: 1,
    })

    render(
      <ExamBankDeliverySelector
        preparation={makePreparation({ examStructureId: 'bp-v1' })}
        onClose={vi.fn()}
        onDelivered={vi.fn()}
      />,
    )

    expect(
      await screen.findByRole('checkbox', { name: /Chọn bàn giao bộ đề SWP391-V1/ }),
    ).toBeEnabled()
    expect(screen.getByRole('checkbox', { name: /Chọn bàn giao bộ đề SWP391-V2/ })).toBeDisabled()
    expect(screen.getByText('Lệch khung đề')).toBeInTheDocument()
  })

  it('selects just one more set when the quota increases from two to three', async () => {
    vi.mocked(examSetBankService.list).mockResolvedValue({
      items: [makeBankItem('first'), makeBankItem('second')],
      totalCount: 2, pageNumber: 1, pageSize: 12, totalPages: 1,
    })
    render(
      <ExamBankDeliverySelector
        preparation={makePreparation({ requiredSetCount: 3, handedOverSetCount: 2 })}
        onClose={vi.fn()}
        onDelivered={vi.fn()}
      />,
    )
    expect(await screen.findByRole('button', { name: 'Bàn giao bổ sung (1 bộ đề)' })).toBeEnabled()
  })

  it('ExamBankDeliverySelector defaults onlyMatchingStructure=true, auto-selects up to remainingNeeded preferring fresh sets, and supports quick buttons + filter reset', async () => {
    vi.mocked(examSetBankService.list)
      .mockResolvedValueOnce({
        items: [],
        totalCount: 0,
        pageNumber: 1,
        pageSize: 12,
        totalPages: 1,
      })
      .mockResolvedValueOnce({
        items: [
          makeBankItem('set-reused', {
            setCode: 'SWP391-REUSED',
            pastUsageCount: 2,
            pastSemesterCodes: ['SP26', 'SU26'],
          }),
          makeBankItem('set-fresh-1', { setCode: 'SWP391-FRESH-1', pastUsageCount: 0 }),
          makeBankItem('set-fresh-2', { setCode: 'SWP391-FRESH-2', pastUsageCount: 0 }),
        ],
        totalCount: 3,
        pageNumber: 1,
        pageSize: 12,
        totalPages: 1,
      })

    render(
      <ExamBankDeliverySelector
        preparation={makePreparation({
          examStructureId: 'bp-v1',
          requiredSetCount: 2,
          handedOverSetCount: 0,
        })}
        onClose={vi.fn()}
        onDelivered={vi.fn()}
      />,
    )

    // Default filter sends structureId and offers 1-click reset when empty
    expect(
      await screen.findByRole('button', { name: 'Tắt lọc khung đề để xem toàn bộ kho' }),
    ).toBeInTheDocument()
    expect(examSetBankService.list).toHaveBeenNthCalledWith(
      1,
      'course-1',
      expect.objectContaining({ structureId: 'bp-v1' }),
      expect.any(AbortSignal),
    )

    fireEvent.click(screen.getByRole('button', { name: 'Tắt lọc khung đề để xem toàn bộ kho' }))

    // Auto-selects the 2 fresh sets over the reused set
    const fresh1 = await screen.findByRole('checkbox', { name: /SWP391-FRESH-1/ })
    const fresh2 = screen.getByRole('checkbox', { name: /SWP391-FRESH-2/ })
    const reused = screen.getByRole('checkbox', { name: /SWP391-REUSED/ })
    expect(fresh1).toBeChecked()
    expect(fresh2).toBeChecked()
    expect(reused).not.toBeChecked()
    expect(screen.getByRole('button', { name: 'Bàn giao 2 bộ đề đã chọn' })).toBeEnabled()

    // Bỏ chọn clears all -> Chọn đủ 2 đề re-selects the 2 fresh sets
    fireEvent.click(screen.getByRole('button', { name: 'Bỏ chọn' }))
    expect(fresh1).not.toBeChecked()
    expect(fresh2).not.toBeChecked()
    expect(screen.getByRole('button', { name: 'Bàn giao 0 bộ đề đã chọn' })).toBeDisabled()

    fireEvent.click(screen.getByRole('button', { name: 'Chọn đủ 2 đề' }))
    expect(fresh1).toBeChecked()
    expect(fresh2).toBeChecked()
    expect(reused).not.toBeChecked()
  })

  it('OfficialBlueprintEditorPanel highlights mismatched point inputs in red, shows delta, and supports confirmed Chia đều điểm', async () => {
    vi.mocked(courseQuestionTypeService.list).mockResolvedValue([sampleQuestionType])
    vi.mocked(officialBlueprintService.listVersions).mockResolvedValue([])
    vi.mocked(officialBlueprintService.getActive).mockResolvedValue({
      hasBlueprint: true,
      blueprint: makeBlueprint({
        sections: [
          {
            id: 'sec-1',
            orderIndex: 1,
            title: 'Phần 1',
            description: null,
            durationMinutes: 10,
            slots: [makeBlueprintSlot(1, { maxPoints: 6 })],
          },
          {
            id: 'sec-2',
            orderIndex: 2,
            title: 'Phần 2',
            description: null,
            durationMinutes: 10,
            slots: [makeBlueprintSlot(2, { sectionId: 'sec-2', maxPoints: 4 })],
          },
        ],
      }),
    })

    render(<OfficialBlueprintEditorPanel courseId="course-1" courseCode="SWP391" />)
    expect(await screen.findByText(/Tổng điểm: 10\.0 \/ 10đ/)).toBeInTheDocument()

    const pointInputs = screen.getAllByLabelText('Điểm *') as HTMLInputElement[]
    expect(pointInputs).toHaveLength(2)
    expect(pointInputs[0]).toHaveAttribute('aria-invalid', 'false')
    expect(pointInputs[1]).toHaveAttribute('aria-invalid', 'false')

    // Change Phần 1 from 6.00 to 5.00 -> total 9.00 (Thiếu 1.00 đ)
    fireEvent.change(pointInputs[0], { target: { value: '5' } })
    expect(pointInputs[0]).toHaveAttribute('aria-invalid', 'true')
    expect(pointInputs[1]).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getAllByText(/Thiếu 1\.00 đ/i).length).toBeGreaterThan(0)

    // Clicking Save when mismatched triggers validation alert & does not call save API
    fireEvent.click(screen.getByRole('button', { name: /Lưu khung đề/i }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/bắt buộc bằng đúng 10\.00 điểm/i)
    expect(officialBlueprintService.save).not.toHaveBeenCalled()

    // confirmed Chia đều điểm rebalances to 5.00 + 5.00 and clears red state
    const splitButtons = screen.getAllByRole('button', { name: 'Chia đều điểm' })
    fireEvent.click(splitButtons[0])
    fireEvent.click(screen.getByRole('button', { name: 'Chia đều' }))
    expect(screen.getByText(/Tổng điểm: 10\.0 \/ 10đ/)).toBeInTheDocument()
    expect(pointInputs[0].value).toBe('5.00')
    expect(pointInputs[1].value).toBe('5.00')
    expect(pointInputs[0]).toHaveAttribute('aria-invalid', 'false')
    expect(pointInputs[1]).toHaveAttribute('aria-invalid', 'false')
  })

  it.each(['ENT402', 'SWD393'])('edits blank section titles in both views for %s', async (code) => {
    vi.mocked(courseQuestionTypeService.list).mockResolvedValue([sampleQuestionType])
    vi.mocked(officialBlueprintService.listVersions).mockResolvedValue([])
    vi.mocked(officialBlueprintService.getActive).mockResolvedValue({
      hasBlueprint: false,
      blueprint: null,
    })
    render(<OfficialBlueprintEditorPanel courseId="course-1" courseCode={code} />)
    const first = await screen.findByLabelText('Tên Phần 1')
    expect(first).toHaveValue('')
    fireEvent.change(first, { target: { value: '   ' } })
    fireEvent.click(screen.getByRole('button', { name: /Lưu khung đề/i }))
    expect(await screen.findAllByText(/Nhập tên phần/i)).not.toHaveLength(0)
    expect(officialBlueprintService.save).not.toHaveBeenCalled()
    fireEvent.change(first, { target: { value: 'Listening' } })
    expect(screen.getByLabelText(/Tên Phần 1/i)).toHaveValue('Listening')
    fireEvent.click(screen.getByRole('button', { name: 'Thêm phần' }))
    expect(screen.getByLabelText('Tên Phần 2')).toHaveValue('')
    fireEvent.change(screen.getByLabelText(/Tên Phần 2/i), { target: { value: 'Writing' } })
    expect(screen.getByLabelText('Tên Phần 2')).toHaveValue('Writing')
    fireEvent.click(screen.getByRole('button', { name: 'Đưa Phần 2 lên' }))
    expect(screen.getByLabelText('Tên Phần 1')).toHaveValue('Writing')
    expect(screen.getByLabelText('Tên Phần 2')).toHaveValue('Listening')
  })

  it('OfficialBlueprintEditorPanel lets TBM add multiple Slots in one Section and saves multi-slot payload', async () => {
    vi.mocked(courseQuestionTypeService.list).mockResolvedValue([sampleQuestionType])
    vi.mocked(officialBlueprintService.listVersions).mockResolvedValue([])
    vi.mocked(officialBlueprintService.getActive).mockResolvedValue({
      hasBlueprint: false,
      blueprint: null,
    })
    vi.mocked(officialBlueprintService.save).mockResolvedValue({
      blueprint: makeBlueprint(),
      createdNewVersion: false,
      previousStructureId: null,
    })

    render(<OfficialBlueprintEditorPanel courseId="course-1" courseCode="SWT301" />)
    expect(await screen.findByText(/Tổng điểm: 10\.0 \/ 10đ/)).toBeInTheDocument()

    fireEvent.change(screen.getByLabelText('Tên Phần 1'), { target: { value: '  Kiểm thử  ' } })

    // Add a second slot into Phần 1 -> auto-rebalances 5.00 + 5.00 = 10.00
    fireEvent.click(screen.getByRole('button', { name: 'Thêm vị trí câu hỏi vào Phần 1' }))
    const pointInputs = screen.getAllByLabelText('Điểm *') as HTMLInputElement[]
    expect(pointInputs).toHaveLength(2)
    expect(pointInputs[0].value).toBe('5.00')
    expect(pointInputs[1].value).toBe('5.00')

    fireEvent.click(screen.getByRole('button', { name: /Lưu khung đề/i }))
    await waitFor(() =>
      expect(officialBlueprintService.save).toHaveBeenCalledWith(
        'course-1',
        expect.objectContaining({
          sections: [
            expect.objectContaining({
              orderIndex: 1,
              title: 'Kiểm thử',
              slots: [
                expect.objectContaining({ slotOrderInSection: 1, maxPoints: 5 }),
                expect.objectContaining({ slotOrderInSection: 2, maxPoints: 5 }),
              ],
            }),
          ],
        }),
      ),
    )
  })

  it('OfficialBlueprintEditorPanel distributes 10.00 evenly across 3 Slots under React StrictMode (3.34 + 3.33 + 3.33)', async () => {
    vi.mocked(courseQuestionTypeService.list).mockResolvedValue([sampleQuestionType])
    vi.mocked(officialBlueprintService.listVersions).mockResolvedValue([])
    vi.mocked(officialBlueprintService.getActive).mockResolvedValue({
      hasBlueprint: true,
      blueprint: makeBlueprint({
        sections: [
          {
            id: 'sec-1',
            orderIndex: 1,
            title: 'Phần 1',
            description: null,
            durationMinutes: 15,
            slots: [
              makeBlueprintSlot(1, { maxPoints: 3 }),
              makeBlueprintSlot(2, { slotOrderInSection: 2, maxPoints: 3 }),
              makeBlueprintSlot(3, { slotOrderInSection: 3, maxPoints: 3 }),
            ],
          },
        ],
      }),
    })

    render(
      <StrictMode>
        <OfficialBlueprintEditorPanel courseId="course-1" courseCode="SWP391" />
      </StrictMode>,
    )
    expect(await screen.findByText(/Tổng điểm: 9\.0 \/ 10đ/)).toBeInTheDocument()

    const splitButtons = screen.getAllByRole('button', { name: 'Chia đều điểm' })
    fireEvent.click(splitButtons[0])
    fireEvent.click(screen.getByRole('button', { name: 'Chia đều' }))

    const pointInputs = screen.getAllByLabelText('Điểm *') as HTMLInputElement[]
    expect(pointInputs).toHaveLength(3)
    expect(pointInputs.map((i) => i.value)).toEqual(['3.34', '3.33', '3.33'])
    expect(screen.getByText(/Tổng điểm: 10\.0 \/ 10đ/)).toBeInTheDocument()
  })

  it('OfficialBlueprintEditorPanel guards version preview load & activate actions when editor is dirty', async () => {
    const v1Blueprint = makeBlueprint({
      id: 'bp-v1',
      version: 1,
      name: 'Khung đề v1',
      isActive: false,
    })
    const v2Blueprint = makeBlueprint({
      id: 'bp-v2',
      version: 2,
      name: 'Khung đề v2',
      isActive: true,
    })
    vi.mocked(courseQuestionTypeService.list).mockResolvedValue([sampleQuestionType])
    vi.mocked(officialBlueprintService.getActive).mockResolvedValue({
      hasBlueprint: true,
      blueprint: v2Blueprint,
    })
    vi.mocked(officialBlueprintService.listVersions).mockResolvedValue([
      {
        id: 'bp-v2',
        courseId: 'course-1',
        parentStructureId: null,
        version: 2,
        name: 'Khung đề v2',
        durationMinutes: 20,
        requiredSetCount: 5,
        sectionCount: 1,
        totalQuestions: 2,
        isActive: true,
        isReferenced: false,
        createdAt: '2026-12-02T00:00:00Z',
      },
      {
        id: 'bp-v1',
        courseId: 'course-1',
        parentStructureId: null,
        version: 1,
        name: 'Khung đề v1',
        durationMinutes: 20,
        requiredSetCount: 5,
        sectionCount: 1,
        totalQuestions: 2,
        isActive: false,
        isReferenced: true,
        createdAt: '2026-12-01T00:00:00Z',
      },
    ])
    vi.mocked(officialBlueprintService.getVersion).mockResolvedValue(v1Blueprint)
    vi.mocked(officialBlueprintService.activateVersion).mockResolvedValue({
      ...v1Blueprint,
      isActive: true,
    })

    render(<OfficialBlueprintEditorPanel courseId="course-1" courseCode="SWP391" />)
    const secInput = await screen.findByLabelText('Tên Phần 1')
    fireEvent.change(secInput, { target: { value: 'Phần 1 chỉnh sửa chưa lưu' } })

    fireEvent.click(screen.getByRole('button', { name: /Lịch sử phiên bản \(2\)/i }))
    const previewButtons = await screen.findAllByRole('button', { name: /Xem chi tiết/i })
    fireEvent.click(previewButtons[1])

    const modalTitle = await screen.findByText(/Khung đề v1: Khung đề v1/i)
    const modal = modalTitle.closest('[role="dialog"]') as HTMLElement
    expect(modal).toBeTruthy()

    // Click "Nạp vào trình sửa" inside preview modal -> triggers dirty confirmation without discarding
    fireEvent.click(within(modal).getByRole('button', { name: /Nạp vào trình sửa/i }))
    expect(await screen.findByText(/Bỏ các thay đổi chưa lưu\?/i)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Tiếp tục chỉnh sửa' }))
    expect(screen.getByLabelText('Tên Phần 1')).toHaveValue('Phần 1 chỉnh sửa chưa lưu')

    // Click "Chọn v1 làm bản hoạt động" inside preview modal -> triggers dirty confirmation before activating
    fireEvent.click(within(modal).getByRole('button', { name: /Chọn v1 làm bản hoạt động/i }))
    expect(await screen.findByText(/Bỏ các thay đổi chưa lưu\?/i)).toBeInTheDocument()
    expect(officialBlueprintService.activateVersion).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Bỏ thay đổi' }))
    await waitFor(() =>
      expect(officialBlueprintService.activateVersion).toHaveBeenCalledWith('course-1', 'bp-v1'),
    )
  })

  it('ExamPreparationDetailPage lists both active and historical blueprint versions sorted active-first and applies historical version in 1 step', async () => {
    const v1Blueprint = makeBlueprint({
      id: 'bp-v1',
      name: 'Khung cũ v1',
      version: 1,
      isActive: false,
      isReferenced: true,
    })
    const v2Blueprint = makeBlueprint({
      id: 'bp-v2',
      name: 'Khung hiện tại v2',
      version: 2,
      isActive: true,
      isReferenced: false,
    })
    const prep = makePreparation({
      examStructureId: 'bp-v2',
      blueprintVersion: 2,
      activeCourseBlueprintId: 'bp-v2',
      activeCourseBlueprintVersion: 2,
      activeCourseBlueprintName: 'Khung hiện tại v2',
      isUsingOutdatedBlueprint: false,
      handedOverSetCount: 0,
      handedOverSets: [],
      status: 'CONFIGURED',
    })

    vi.mocked(examPreparationService.list).mockResolvedValue([prep])
    vi.mocked(examPreparationService.papers).mockResolvedValue([])
    vi.mocked(examPreparationService.blueprint).mockResolvedValue({
      id: 'bp-v2',
      name: 'Khung hiện tại v2',
      totalQuestions: 2,
      durationMinutes: 20,
      easyCount: 1,
      mediumCount: 1,
      hardCount: 0,
      cloIds: [],
    })
    vi.mocked(officialBlueprintService.listVersions).mockResolvedValue([
      {
        id: 'bp-v1',
        courseId: 'course-1',
        parentStructureId: null,
        version: 1,
        name: 'Khung cũ v1',
        durationMinutes: 20,
        requiredSetCount: 2,
        sectionCount: 1,
        totalQuestions: 2,
        isActive: false,
        isReferenced: true,
        createdAt: '2026-12-01T00:00:00Z',
      },
      {
        id: 'bp-v2',
        courseId: 'course-1',
        parentStructureId: 'bp-v1',
        version: 2,
        name: 'Khung hiện tại v2',
        durationMinutes: 20,
        requiredSetCount: 2,
        sectionCount: 1,
        totalQuestions: 2,
        isActive: true,
        isReferenced: false,
        createdAt: '2026-12-02T00:00:00Z',
      },
    ])
    vi.mocked(officialBlueprintService.getVersion).mockImplementation(async (_, id) =>
      id === 'bp-v1' ? v1Blueprint : v2Blueprint,
    )
    vi.mocked(officialExamService.getSessions).mockResolvedValue([
      {
        id: 'session-1',
        courseId: 'course-1',
        semesterId: 'sem-1',
        title: 'Kỳ thi SWP391 FE',
        examDate: '2099-12-31',
        examAttemptType: 'FE',
        hasFollowUp: false,
        maxFollowUpQuestions: 0,
        examInputMode: 'VoiceOnly',
        transcriptBufferSeconds: 0,
        status: 'scheduled',
      },
    ])
    vi.mocked(examPreparationService.switchBlueprintVersion).mockResolvedValue({
      sessionId: 'session-1',
      examStructureId: 'bp-v1',
      blueprintVersion: 1,
      blueprintName: 'Khung cũ v1',
      migratedAssignmentCount: 0,
    })

    render(
      <MemoryRouter initialEntries={['/department-head/exam-structures/session-1']}>
        <Routes>
          <Route
            path="/department-head/exam-structures/:sessionId"
            element={<ExamPreparationDetailPage />}
          />
        </Routes>
      </MemoryRouter>,
    )

    fireEvent.click(await screen.findByRole('button', { name: 'Xem khung đề' }))
    const dialog = await screen.findByRole('dialog', { name: 'Xem khung đề' })
    const dropdownTrigger = await within(dialog).findByRole('button', {
      name: 'Chọn khung đề',
    })
    fireEvent.click(dropdownTrigger)

    const options = await screen.findAllByRole('option')
    expect(options).toHaveLength(2)
    expect(options[0].textContent).toContain('Khung hiện tại v2 · v2')
    expect(options[0].textContent).toContain('Đang hoạt động')
    expect(options[1].textContent).toContain('Khung cũ v1 · v1')
    expect(options[1].textContent).toContain('Lịch sử')

    fireEvent.click(options[1])
    const applyButton = await within(dialog).findByRole('button', {
      name: /Áp dụng v1 cho đợt thi/i,
    })
    fireEvent.click(applyButton)

    await waitFor(() =>
      expect(examPreparationService.switchBlueprintVersion).toHaveBeenCalledWith(
        'session-1',
        'bp-v1',
      ),
    )
  })
})
