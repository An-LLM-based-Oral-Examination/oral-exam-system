import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CourseQuestionTypesPanel } from '@/components/official-exams/CourseQuestionTypesPanel'
import { OfficialBlueprintEditorPanel } from '@/components/official-exams/OfficialBlueprintEditorPanel'
import { ExamPreparationDetailPage } from '@/pages/department-head/ExamPreparationDetailPage'
import { classService } from '@/services/class.service'
import { courseCloService } from '@/services/courseClo.service'
import { courseQuestionTypeService } from '@/services/courseQuestionType.service'
import { examPreparationService } from '@/services/examPreparation.service'
import { examSetBankService } from '@/services/examSetBank.service'
import { lecturerAssignmentService } from '@/services/lecturerAssignment.service'
import { officialBlueprintService } from '@/services/officialBlueprint.service'
import { officialExamService } from '@/services/officialExam.service'
import type {
  CourseQuestionTypeDto,
  OfficialBlueprintDto,
  OfficialBlueprintSlotDto,
  QuestionArchetype,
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

function makeQuestionType(
  id: string,
  name: string,
  archetypeCode: QuestionArchetype,
  overrides: Partial<CourseQuestionTypeDto> = {},
): CourseQuestionTypeDto {
  return {
    id,
    courseId: 'course-1',
    code: id.toUpperCase(),
    name,
    description: null,
    displayOrder: 1,
    isActive: true,
    usageCount: 0,
    canDelete: true,
    archetypeCode,
    createdBy: 'head-1',
    createdAt: '2026-12-01T00:00:00Z',
    updatedAt: '2026-12-01T00:00:00Z',
    ...overrides,
  }
}

function makeSlot(
  index: number,
  overrides: Partial<OfficialBlueprintSlotDto> = {},
): OfficialBlueprintSlotDto {
  return {
    id: `slot-${index}`,
    sectionId: 'sec-1',
    slotOrderInSection: index,
    globalOrderIndex: index,
    questionTypeId: 'qt-oral',
    questionTypeName: 'Vấn đáp lý thuyết',
    archetypeCode: 'ORAL_STANDARD',
    cloId: 'clo-1',
    cloCode: 'CLO1',
    difficulty: 'medium',
    bloomLevel: 'Apply',
    maxPoints: 5,
    inputMode: 'VoiceOnly',
    transcriptBufferSeconds: null,
    hasFollowUp: false,
    maxFollowUpQuestions: 0,
    durationSeconds: null,
    prepSeconds: null,
    minSubItems: 0,
    maxSubItems: 0,
    contextSourceSlotId: null,
    contextSourceGlobalOrderIndex: null,
    gradingMode: 'TRANSCRIPT_RUBRIC',
    maxAudioPlays: null,
    allowNotepad: false,
    keepStimulusVisible: true,
    ...overrides,
  }
}

function makeBlueprint(overrides: Partial<OfficialBlueprintDto> = {}): OfficialBlueprintDto {
  return {
    id: 'bp-v4',
    courseId: 'course-1',
    courseCode: 'PEN401',
    name: 'Khung đề đa kỹ năng PEN401',
    structureKind: 'OFFICIAL',
    version: 1,
    parentStructureId: null,
    totalQuestions: 2,
    easyCount: 0,
    mediumCount: 2,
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
        title: 'Đọc & Viết',
        description: null,
        durationMinutes: 10,
        hasStrictSlotTimers: false,
        allowSlotCarryOver: false,
        slots: [makeSlot(1, { maxPoints: 5 }), makeSlot(2, { maxPoints: 5 })],
      },
    ],
    ...overrides,
  }
}

describe('MF-04 v4.1 — Department Head (Trưởng Bộ Môn) Multi-Discipline Blueprint & Question Types', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    vi.mocked(courseCloService.list).mockResolvedValue([
      {
        id: 'clo-1',
        courseId: 'course-1',
        cloCode: 'CLO1',
        description: 'Hiểu và phân tích',
        bloomLevel: 'Apply',
        orderIndex: 1,
        isActive: true,
        createdAt: '2026-12-01T00:00:00Z',
      },
    ])
    vi.mocked(courseCloService.getManagedCourses).mockResolvedValue([
      { id: 'course-1', code: 'PEN401', name: 'English Integrated Oral' },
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
    vi.mocked(officialBlueprintService.listVersions).mockResolvedValue([])
  })

  afterEach(cleanup)

  it('CourseQuestionTypesPanel supports all 7 archetypes, renders archetype badge, and translates 409 QUESTION_TYPE_ARCHETYPE_IN_USE', async () => {
    const inUseType = makeQuestionType('qt-1', 'Lý thuyết cốt lõi', 'ORAL_STANDARD', {
      usageCount: 4,
      canDelete: false,
    })
    const createdType = makeQuestionType(
      'qt-2',
      'Đọc thông báo & Nghe hội thoại',
      'STIMULUS_MULTI_ORAL',
      {
        displayOrder: 2,
      },
    )

    vi.mocked(courseQuestionTypeService.list)
      .mockResolvedValueOnce([inUseType])
      .mockResolvedValueOnce([inUseType, createdType])
    vi.mocked(courseQuestionTypeService.create).mockResolvedValue(createdType)
    vi.mocked(courseQuestionTypeService.update).mockRejectedValueOnce({
      response: {
        status: 409,
        data: {
          type: 'https://oralexam.fpt.edu.vn/errors/question-type-archetype-in-use',
          extensions: { errorCode: 'QUESTION_TYPE_ARCHETYPE_IN_USE' },
          detail: 'QUESTION_TYPE_ARCHETYPE_IN_USE',
        },
      },
    })

    render(<CourseQuestionTypesPanel courseId="course-1" courseCode="PEN401" />)
    expect(await screen.findByText('Lý thuyết cốt lõi')).toBeInTheDocument()
    expect(screen.getByText('Vấn đáp chuẩn')).toBeInTheDocument()

    // Create dialog lists all 7 standard archetypes and submits STIMULUS_MULTI_ORAL
    fireEvent.click(screen.getByRole('button', { name: 'Thêm loại câu hỏi' }))
    const createDialog = await screen.findByRole('dialog', { name: 'Thêm loại câu hỏi mới' })
    const archetypeSelect = within(createDialog).getByRole('button', { name: 'Dạng câu hỏi' })
    expect(archetypeSelect).toHaveTextContent('Vấn đáp chuẩn')

    fireEvent.change(within(createDialog).getByLabelText(/Tên loại câu hỏi/i), {
      target: { value: 'Đọc thông báo & Nghe hội thoại' },
    })
    fireEvent.click(archetypeSelect)
    expect(await screen.findAllByRole('option')).toHaveLength(7)
    fireEvent.click(screen.getByRole('option', { name: 'Ngữ liệu & Nhiều câu con' }))
    expect(
      within(createDialog).queryByText(/Bài đọc, tình huống hoặc file nghe R2/i),
    ).not.toBeInTheDocument()

    fireEvent.click(within(createDialog).getByRole('button', { name: 'Tạo loại câu hỏi' }))
    await waitFor(() =>
      expect(courseQuestionTypeService.create).toHaveBeenCalledWith(
        'course-1',
        expect.objectContaining({
          name: 'Đọc thông báo & Nghe hội thoại',
          archetypeCode: 'STIMULUS_MULTI_ORAL',
        }),
      ),
    )
    expect(await screen.findByText('Ngữ liệu · Đa câu')).toBeInTheDocument()

    // Editing an in-use question type warns proactively & surfaces clean 409 QUESTION_TYPE_ARCHETYPE_IN_USE error
    fireEvent.click(screen.getAllByRole('button', { name: 'Sửa' })[0])
    const editDialog = await screen.findByRole('dialog', { name: 'Cập nhật loại câu hỏi' })
    expect(within(editDialog).getByText(/đang được tham chiếu \(4 lượt\)/i)).toBeInTheDocument()
    fireEvent.click(within(editDialog).getByRole('button', { name: 'Dạng câu hỏi' }))
    fireEvent.click(await screen.findByRole('option', { name: 'Viết bài luận văn bản' }))
    fireEvent.click(within(editDialog).getByRole('button', { name: 'Lưu thay đổi' }))

    expect(await within(editDialog).findByRole('alert')).toHaveTextContent(
      'Không thể đổi kiểu bài học thuật vì loại câu hỏi này đang được câu hỏi hoặc khung đề tham chiếu.',
    )
  })

  it('OfficialBlueprintEditorPanel bounds a strict slot timer by its Section and clears it when toggled off', async () => {
    const qtOral = makeQuestionType('qt-oral', 'Vấn đáp lý thuyết', 'ORAL_STANDARD')
    vi.mocked(courseQuestionTypeService.list).mockResolvedValue([qtOral])
    const initialBp = makeBlueprint({
      sections: [
        {
          id: 'sec-1',
          orderIndex: 1,
          title: 'Lý thuyết',
          description: null,
          durationMinutes: 2, // 120 seconds budget
          hasStrictSlotTimers: true,
          allowSlotCarryOver: false,
          slots: [makeSlot(1, { maxPoints: 10, durationSeconds: 120 })],
        },
      ],
    })
    const savedStrictBp = makeBlueprint({
      sections: [
        {
          id: 'sec-1',
          orderIndex: 1,
          title: 'Lý thuyết',
          description: null,
          durationMinutes: 2,
          hasStrictSlotTimers: true,
          allowSlotCarryOver: false,
          slots: [makeSlot(1, { maxPoints: 10, durationSeconds: 45 })],
        },
      ],
    })
    vi.mocked(officialBlueprintService.getActive)
      .mockResolvedValueOnce({ hasBlueprint: true, blueprint: initialBp })
      .mockResolvedValueOnce({ hasBlueprint: true, blueprint: savedStrictBp })
      .mockResolvedValue({ hasBlueprint: true, blueprint: initialBp })
    vi.mocked(officialBlueprintService.save).mockResolvedValue({
      blueprint: savedStrictBp,
      createdNewVersion: false,
      previousStructureId: null,
    })

    render(<OfficialBlueprintEditorPanel courseId="course-1" courseCode="SWP391" />)
    expect(await screen.findByText(/Tổng điểm: 10\.0 \/ 10đ/)).toBeInTheDocument()
    // Explicit absolute hard-timer section hint
    expect(screen.getAllByTitle(/Thời gian dư không được chuyển/)[0]).toBeInTheDocument()
    // Single-question ORAL_STANDARD slots hide sub-item corridor, media controls, and removed per-slot/prep timers.
    expect(screen.queryByLabelText('Tối thiểu')).toBeNull()
    expect(screen.queryByLabelText('Tối đa')).toBeNull()
    expect(screen.queryByText(/Yêu cầu âm thanh/i)).toBeNull()
    expect(screen.queryByLabelText(/Thời lượng cứng vị trí/i)).toBeNull()
    expect(screen.queryByLabelText(/Đồng hồ cứng theo từng Vị trí — Phần 1/i)).toBeNull()
    expect(screen.queryByLabelText(/Chuyển giờ dư sang Vị trí tiếp theo trong Phần 1/i)).toBeNull()
    expect(screen.queryByLabelText(/Thời gian chuẩn bị/i)).toBeNull()

    // Section-level 2-tier scoring rules and authoring guidelines are configurable by TBM
    const scoringRuleInput = screen.getByLabelText(/Hướng dẫn chấm điểm/i)
    const authoringGuideInput = screen.getByLabelText(/Hướng dẫn soạn đề/i)
    fireEvent.change(scoringRuleInput, {
      target: { value: '1.0 khi đúng từ & rõ; 0.5 khi thiếu âm cuối -s/-es/-ed.' },
    })
    fireEvent.change(authoringGuideInput, {
      target: { value: 'Difficulty mix: 3 easy, 4 average, 3 challenging.' },
    })

    // Save enforces Part-only timing (hasStrictSlotTimers=false, durationSeconds=null, prepSeconds=null) + sends Section rules
    fireEvent.click(screen.getByRole('button', { name: /Lưu khung đề/i }))
    await waitFor(() =>
      expect(officialBlueprintService.save).toHaveBeenCalledWith(
        'course-1',
        expect.objectContaining({
          sections: [
            expect.objectContaining({
              hasStrictSlotTimers: false,
              allowSlotCarryOver: false,
              scoringRuleNotes: '1.0 khi đúng từ & rõ; 0.5 khi thiếu âm cuối -s/-es/-ed.',
              authoringGuidelineNotes: 'Difficulty mix: 3 easy, 4 average, 3 challenging.',
              slots: [
                expect.objectContaining({
                  slotOrderInSection: 1,
                  durationSeconds: null,
                  prepSeconds: null,
                }),
              ],
            }),
          ],
        }),
      ),
    )
  })

  it('rejects an earlier source in the same section even on a saved blueprint', async () => {
    vi.mocked(courseQuestionTypeService.list).mockResolvedValue([
      makeQuestionType('qt-oral', 'Vấn đáp', 'ORAL_STANDARD'),
      makeQuestionType('qt-repro', 'Đối chiếu', 'ORAL_REPRODUCTION'),
    ])
    vi.mocked(officialBlueprintService.getActive).mockResolvedValue({
      hasBlueprint: true,
      blueprint: makeBlueprint({
        totalQuestions: 2,
        sections: [{
          id: 'sec-1', orderIndex: 1, title: 'Vấn đáp', description: null,
          durationMinutes: 10, hasStrictSlotTimers: false, allowSlotCarryOver: false,
          slots: [
            makeSlot(1, { maxPoints: 5 }),
            makeSlot(2, {
              maxPoints: 5, questionTypeId: 'qt-repro', questionTypeName: 'Đối chiếu',
              archetypeCode: 'ORAL_REPRODUCTION', gradingMode: 'CROSS_BLOCK_CHECK',
              contextSourceGlobalOrderIndex: 1,
            }),
          ],
        }],
      }),
    })
    render(<OfficialBlueprintEditorPanel courseId="course-1" courseCode="ENT303" />)
    expect(await screen.findByText('Cần có vị trí ở phần trước để đối chiếu.')).toBeInTheDocument()
    expect(screen.queryByLabelText(/Vị trí nguồn đối chiếu/i)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /Lưu khung đề/i }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/phần trước/i)
    expect(officialBlueprintService.save).not.toHaveBeenCalled()
  })

  it('OfficialBlueprintEditorPanel expands contextual controls for STIMULUS_MULTI_ORAL, TEXT_WRITING, and ORAL_REPRODUCTION with DAG enforcement', async () => {
    const qtStimulus = makeQuestionType('qt-stim', 'Đọc & Nghe hội thoại', 'STIMULUS_MULTI_ORAL', {
      displayOrder: 1,
    })
    const qtWriting = makeQuestionType('qt-write', 'Viết đoạn văn', 'TEXT_WRITING', {
      displayOrder: 2,
    })
    const qtRepro = makeQuestionType('qt-repro', 'Trình bày lại bài viết', 'ORAL_REPRODUCTION', {
      displayOrder: 3,
    })
    const qtOral = makeQuestionType('qt-oral', 'Vấn đáp chuẩn', 'ORAL_STANDARD', {
      displayOrder: 4,
    })

    vi.mocked(courseQuestionTypeService.list).mockResolvedValue([
      qtStimulus,
      qtWriting,
      qtRepro,
      qtOral,
    ])
    vi.mocked(officialBlueprintService.getActive).mockResolvedValue({
      hasBlueprint: true,
      blueprint: makeBlueprint({
        totalQuestions: 3,
        sections: [
          {
            id: 'sec-1',
            orderIndex: 1,
            title: 'Đọc Nghe',
            description: null,
            durationMinutes: 10,
            hasStrictSlotTimers: false,
            allowSlotCarryOver: false,
            slots: [
              makeSlot(1, {
                questionTypeId: 'qt-stim',
                questionTypeName: qtStimulus.name,
                archetypeCode: 'STIMULUS_MULTI_ORAL',
                maxPoints: 4,
                minSubItems: 2,
                maxSubItems: 4,
                gradingMode: 'TRANSCRIPT_RUBRIC',
              }),
            ],
          },
          {
            id: 'sec-2',
            orderIndex: 2,
            title: 'Viết luận',
            description: null,
            durationMinutes: 10,
            hasStrictSlotTimers: false,
            allowSlotCarryOver: false,
            slots: [
              makeSlot(2, {
                sectionId: 'sec-2',
                slotOrderInSection: 1,
                questionTypeId: 'qt-write',
                questionTypeName: qtWriting.name,
                archetypeCode: 'TEXT_WRITING',
                maxPoints: 4,
                gradingMode: 'TEXT_RUBRIC',
              }),
            ],
          },
          {
            id: 'sec-3',
            orderIndex: 3,
            title: 'Đối chiếu',
            description: null,
            durationMinutes: 5,
            hasStrictSlotTimers: false,
            allowSlotCarryOver: false,
            slots: [
              makeSlot(3, {
                sectionId: 'sec-3',
                slotOrderInSection: 1,
                questionTypeId: 'qt-repro',
                questionTypeName: qtRepro.name,
                archetypeCode: 'ORAL_REPRODUCTION',
                maxPoints: 2,
                gradingMode: 'CROSS_BLOCK_CHECK',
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

    render(<OfficialBlueprintEditorPanel courseId="course-1" courseCode="ENT303" />)
    expect(await screen.findByText(/Tổng điểm: 10\.0 \/ 10đ/)).toBeInTheDocument()

    // STIMULUS_MULTI_ORAL (TRANSCRIPT_RUBRIC) has interactive Chế độ trả lời select;
    // TEXT_WRITING locks TEXT_RUBRIC (không ghi âm); ORAL_REPRODUCTION locks mandatory VoiceOnly (no select, no follow-up, no sub-items).
    expect(screen.getAllByLabelText('Chế độ trả lời')).toHaveLength(1)
    expect(screen.getAllByLabelText('Phương thức chấm')).toHaveLength(1)
    expect(screen.queryByText(/VoiceOnly/)).toBeNull()
    expect(screen.queryByText(/Câu hỏi phụ/i)).toBeNull()

    // STIMULUS_MULTI_ORAL: toggle Audio R2 & Notepad
    fireEvent.click(screen.getByText(/Yêu cầu âm thanh/i))
    expect(screen.getByLabelText(/Số lượt nghe tối đa/i)).toBeEnabled()
    fireEvent.change(screen.getByLabelText(/Số lượt nghe tối đa/i), { target: { value: '2' } })
    fireEvent.click(screen.getByText(/Dùng bảng nháp/i))

    // STIMULUS_MULTI_ORAL blocks minSubItems = 0
    const minSubInputs = screen.getAllByLabelText('Tối thiểu')
    fireEvent.change(minSubInputs[0], { target: { value: '0' } })
    fireEvent.click(screen.getByRole('button', { name: /Lưu khung đề/i }))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      /bắt buộc hành lang câu hỏi con từ 1 đến 20/i,
    )
    expect(officialBlueprintService.save).not.toHaveBeenCalled()

    // Restore valid minSubItems = 3
    fireEvent.change(minSubInputs[0], { target: { value: '3' } })

    // ORAL_REPRODUCTION (Phần 3) must pick a prior section (DAG: only Câu 1 and Câu 2).
    const sourceSelect = screen.getByLabelText(/Vị trí nguồn đối chiếu/i) as HTMLButtonElement
    fireEvent.click(sourceSelect)
    const optionTexts = (await screen.findAllByRole('option')).map((o) => o.textContent ?? '')
    expect(optionTexts).toHaveLength(3) // placeholder + Slot 1 + Slot 2
    expect(optionTexts.some((t) => t.includes('Câu 1'))).toBe(true)
    expect(optionTexts.some((t) => t.includes('Câu 2'))).toBe(true)
    expect(optionTexts.some((t) => t.includes('Câu 3'))).toBe(false)

    fireEvent.click(sourceSelect)
    // Saving without selecting source slot is blocked
    fireEvent.click(screen.getByRole('button', { name: /Lưu khung đề/i }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/bắt buộc chọn Vị trí nguồn/i)
    expect(officialBlueprintService.save).not.toHaveBeenCalled()

    // Select Phần 2 (TEXT_WRITING) as context source -> save succeeds with contextSourceGlobalOrderIndex: 2.
    fireEvent.click(sourceSelect)
    fireEvent.click(await screen.findByRole('option', { name: /Câu 2/ }))
    fireEvent.click(screen.getByRole('button', { name: /Lưu khung đề/i }))

    await waitFor(() =>
      expect(officialBlueprintService.save).toHaveBeenCalledWith(
        'course-1',
        expect.objectContaining({
          sections: [
            expect.objectContaining({
              slots: [
                expect.objectContaining({
                  slotOrderInSection: 1,
                  minSubItems: 3,
                  maxSubItems: 4,
                  maxAudioPlays: 2,
                  allowNotepad: true,
                  keepStimulusVisible: true,
                  gradingMode: 'TRANSCRIPT_RUBRIC',
                }),
              ],
            }),
            expect.objectContaining({
              slots: [
                expect.objectContaining({
                  slotOrderInSection: 1,
                  gradingMode: 'TEXT_RUBRIC',
                  hasFollowUp: false,
                  maxFollowUpQuestions: 0,
                  inputMode: 'VoiceOnly',
                  transcriptBufferSeconds: null,
                }),
              ],
            }),
            expect.objectContaining({
              slots: [
                expect.objectContaining({
                  slotOrderInSection: 1,
                  gradingMode: 'CROSS_BLOCK_CHECK',
                  contextSourceGlobalOrderIndex: 2,
                }),
              ],
            }),
          ],
        }),
      ),
    )

    // Wait for reload after save, then verify switching ORAL_REPRODUCTION -> ORAL_STANDARD resets gradingMode & context source
    await waitFor(() => expect(officialBlueprintService.getActive).toHaveBeenCalledTimes(2))
    const qtSelects = screen.getAllByLabelText('Loại câu hỏi') as HTMLButtonElement[]
    fireEvent.click(qtSelects[2])
    fireEvent.click(await screen.findByRole('option', { name: /Vấn đáp chuẩn/ }))
    expect(screen.queryByLabelText(/Vị trí nguồn đối chiếu/i)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /Lưu khung đề/i }))
    await waitFor(() =>
      expect(officialBlueprintService.save).toHaveBeenLastCalledWith(
        'course-1',
        expect.objectContaining({
          sections: [
            expect.objectContaining({
              slots: [expect.objectContaining({ questionTypeId: 'qt-stim' })],
            }),
            expect.objectContaining({
              slots: [expect.objectContaining({ questionTypeId: 'qt-write' })],
            }),
            expect.objectContaining({
              slots: [
                expect.objectContaining({
                  slotOrderInSection: 1,
                  questionTypeId: 'qt-oral',
                  gradingMode: 'TRANSCRIPT_RUBRIC',
                  contextSourceGlobalOrderIndex: null,
                }),
              ],
            }),
          ],
        }),
      ),
    )

    // Adding a new Section creates one new Slot.
    fireEvent.click(screen.getByLabelText('Đơn vị điểm'))
    fireEvent.click(await screen.findByRole('option', { name: 'Phần trăm' }))
    expect(screen.getByText('Tổng tỷ trọng: 100.0% / 100%')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Thêm phần' }))
    expect(screen.getByText(/4 câu/)).toBeInTheDocument()
  }, 15_000)

  it('ExamPreparationDetailPage read-only blueprint modal renders v4.1 section timers and slot chips cleanly', async () => {
    const v4Blueprint = makeBlueprint({
      totalQuestions: 3,
      sections: [
        {
          id: 'sec-1',
          orderIndex: 1,
          title: 'Đọc Nghe & Viết',
          description: null,
          scoringRuleNotes: 'Quy chế chấm chung Phần 1: đọc rõ âm cuối.',
          authoringGuidelineNotes: 'Quy chuẩn soạn chung Phần 1: ngữ cảnh học thuật.',
          durationMinutes: 20,
          hasStrictSlotTimers: true,
          allowSlotCarryOver: true,
          slots: [
            makeSlot(1, {
              id: 'slot-stim',
              questionTypeName: 'Đọc & Nghe',
              archetypeCode: 'STIMULUS_MULTI_ORAL',
              maxPoints: 4,
              durationSeconds: 300,
              prepSeconds: 60,
              minSubItems: 3,
              maxSubItems: 5,
              maxAudioPlays: 2,
              allowNotepad: true,
              gradingMode: 'TRANSCRIPT_RUBRIC',
              scoringRuleNotes: 'Quy chế riêng Vị trí 1: chấm phát âm 30%.',
              authoringGuidelineNotes: 'Quy chuẩn riêng Vị trí 1: 3-5 câu hỏi ngắn.',
            }),
            makeSlot(2, {
              id: 'slot-write',
              questionTypeName: 'Viết luận',
              archetypeCode: 'TEXT_WRITING',
              maxPoints: 4,
              durationSeconds: 600,
              gradingMode: 'TEXT_RUBRIC',
            }),
            makeSlot(3, {
              id: 'slot-repro',
              questionTypeName: 'Trình bày lại',
              archetypeCode: 'ORAL_REPRODUCTION',
              maxPoints: 2,
              durationSeconds: 120,
              contextSourceSlotId: 'slot-write',
              contextSourceGlobalOrderIndex: 2,
              gradingMode: 'CROSS_BLOCK_CHECK',
            }),
          ],
        },
      ],
    })

    vi.mocked(examPreparationService.list).mockResolvedValue([
      {
        id: 'prep-v4',
        sessionId: 'session-v4',
        title: 'Kỳ thi PEN401 FE',
        courseId: 'course-1',
        courseCode: 'PEN401',
        semesterId: 'sem-1',
        semesterCode: 'FA26',
        examStructureId: 'bp-v4',
        status: 'IN_PROGRESS',
        requiredSetCount: 2,
        approvedSetCount: 0,
        handedOverSetCount: 0,
        handedOverSets: [],
        deadline: '2099-12-31T10:00:00Z',
        notes: null,
        requestedAt: '2026-12-01T00:00:00Z',
        handedOverAt: null,
        assignments: [],
      },
    ])
    vi.mocked(examPreparationService.papers).mockResolvedValue([])
    vi.mocked(examPreparationService.blueprint).mockResolvedValue({
      id: 'bp-v4',
      name: v4Blueprint.name,
      totalQuestions: 3,
      durationMinutes: 20,
      easyCount: 0,
      mediumCount: 3,
      hardCount: 0,
      cloIds: [],
    })
    vi.mocked(officialBlueprintService.getVersion).mockResolvedValue(v4Blueprint)
    vi.mocked(officialExamService.getSessions).mockResolvedValue([
      {
        id: 'session-v4',
        courseId: 'course-1',
        semesterId: 'sem-1',
        title: 'Kỳ thi PEN401 FE',
        examDate: '2099-12-31',
        examAttemptType: 'FE',
        hasFollowUp: false,
        maxFollowUpQuestions: 0,
        examInputMode: 'VoiceOnly',
        transcriptBufferSeconds: 0,
        status: 'scheduled',
      },
    ])

    render(
      <MemoryRouter initialEntries={['/department-head/exam-structures/session-v4']}>
        <Routes>
          <Route
            path="/department-head/exam-structures/:sessionId"
            element={<ExamPreparationDetailPage />}
          />
        </Routes>
      </MemoryRouter>,
    )

    fireEvent.click(await screen.findByRole('button', { name: 'Xem khung đề' }))
    const dialog = await screen.findByRole('dialog', {
      name: 'Xem khung đề',
    })
    expect(await within(dialog).findByRole('heading', { name: 'Khung đề đa kỹ năng PEN401' })).toBeVisible()
    expect(within(dialog).queryByText('Đồng hồ cứng vị trí · Chuyển giờ dư trong Phần')).toBeNull()
    expect(within(dialog).queryByText('Giờ cứng 300s')).toBeNull()
    expect(within(dialog).queryByText('Chuẩn bị 60s')).toBeNull()
    expect(within(dialog).getAllByText(/Quy chế chấm chung Phần 1/i)).toHaveLength(2)
    expect(within(dialog).getByText(/Quy chuẩn soạn chung Phần 1/i)).toBeInTheDocument()
    expect(within(dialog).getByText(/Quy chế riêng Vị trí 1/i)).toBeInTheDocument()
    expect(within(dialog).getByText(/Quy chuẩn riêng Vị trí 1/i)).toBeInTheDocument()
    expect(within(dialog).getByText('Ngữ liệu · Đa câu')).toBeInTheDocument()
    expect(within(dialog).getByText('3–5 câu con')).toBeInTheDocument()
    expect(within(dialog).getByText('Audio tối đa 2 lần')).toBeInTheDocument()
    expect(within(dialog).getByText('Bảng nháp')).toBeInTheDocument()
    expect(within(dialog).getByText('Viết luận')).toBeInTheDocument()
    expect(within(dialog).getByText('Bài viết + Rubric')).toBeInTheDocument()
    expect(within(dialog).getByText('Đối chiếu từ Phần 1 · Vị trí 2')).toBeInTheDocument()
  })

  it('Wave 2A Hardening: OfficialBlueprintEditorPanel resets prepSeconds on switch to ORAL_STANDARD and supports decimal % typing (12.5% / 0.5%)', async () => {
    const qtStimulus = makeQuestionType('qt-stim', 'Đọc & Nghe', 'STIMULUS_MULTI_ORAL', {
      displayOrder: 1,
    })
    const qtOral = makeQuestionType('qt-oral', 'Vấn đáp chuẩn', 'ORAL_STANDARD', {
      displayOrder: 2,
    })

    vi.mocked(courseQuestionTypeService.list).mockResolvedValue([qtStimulus, qtOral])
    vi.mocked(officialBlueprintService.getActive).mockResolvedValue({
      hasBlueprint: true,
      blueprint: makeBlueprint({
        totalQuestions: 3,
        sections: [
          {
            id: 'sec-1',
            orderIndex: 1,
            title: 'Đọc & Nghe',
            description: null,
            durationMinutes: 15,
            hasStrictSlotTimers: false,
            allowSlotCarryOver: false,
            slots: [
              makeSlot(1, {
                questionTypeId: 'qt-stim',
                questionTypeName: qtStimulus.name,
                archetypeCode: 'STIMULUS_MULTI_ORAL',
                maxPoints: 4,
                prepSeconds: 45,
                minSubItems: 2,
                maxSubItems: 4,
              }),
            ],
          },
          {
            id: 'sec-2',
            orderIndex: 2,
            title: 'Vấn đáp 1',
            description: null,
            durationMinutes: 15,
            hasStrictSlotTimers: false,
            allowSlotCarryOver: false,
            slots: [
              makeSlot(2, {
                sectionId: 'sec-2',
                slotOrderInSection: 1,
                questionTypeId: 'qt-oral',
                questionTypeName: qtOral.name,
                archetypeCode: 'ORAL_STANDARD',
                maxPoints: 3,
              }),
            ],
          },
          {
            id: 'sec-3',
            orderIndex: 3,
            title: 'Vấn đáp 2',
            description: null,
            durationMinutes: 15,
            hasStrictSlotTimers: false,
            allowSlotCarryOver: false,
            slots: [
              makeSlot(3, {
                sectionId: 'sec-3',
                slotOrderInSection: 1,
                questionTypeId: 'qt-oral',
                questionTypeName: qtOral.name,
                archetypeCode: 'ORAL_STANDARD',
                maxPoints: 3,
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

    render(<OfficialBlueprintEditorPanel courseId="course-1" courseCode="ENT303" />)
    expect(await screen.findByText(/Tổng điểm: 10\.0 \/ 10đ/)).toBeInTheDocument()

    // Prep timer input is removed completely under Part-only timing policy
    expect(screen.queryByLabelText(/Thời gian chuẩn bị/i)).toBeNull()

    // Switch Slot 1 from STIMULUS_MULTI_ORAL to ORAL_STANDARD
    const qtSelects = screen.getAllByLabelText('Loại câu hỏi') as HTMLButtonElement[]
    fireEvent.click(qtSelects[0])
    fireEvent.click(await screen.findByRole('option', { name: /Vấn đáp chuẩn/ }))
    expect(screen.queryByLabelText(/Thời gian chuẩn bị/i)).toBeNull()

    // Toggle to percent mode and type decimal percentages 12.5% and 0.5% (preserving trailing dot during typing)
    fireEvent.click(screen.getByLabelText('Đơn vị điểm'))
    fireEvent.click(await screen.findByRole('option', { name: 'Phần trăm' }))
    const pctInputs = screen.getAllByLabelText('Tỷ trọng (%) *') as HTMLInputElement[]
    expect(pctInputs).toHaveLength(3)

    fireEvent.change(pctInputs[0], { target: { value: '12.' } })
    expect(pctInputs[0].value).toBe('12.')
    fireEvent.change(pctInputs[0], { target: { value: '12.5' } })
    expect(pctInputs[0].value).toBe('12.5')
    fireEvent.blur(pctInputs[0])
    expect(pctInputs[0].value).toBe('12.5')

    fireEvent.change(pctInputs[1], { target: { value: '0.' } })
    expect(pctInputs[1].value).toBe('0.')
    fireEvent.change(pctInputs[1], { target: { value: '0.5' } })
    expect(pctInputs[1].value).toBe('0.5')
    fireEvent.blur(pctInputs[1])
    expect(pctInputs[1].value).toBe('0.5')

    fireEvent.change(pctInputs[2], { target: { value: '87' } })
    expect(screen.getByText('Tổng tỷ trọng: 100.0% / 100%')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /Lưu khung đề/i }))
    await waitFor(() =>
      expect(officialBlueprintService.save).toHaveBeenCalledWith(
        'course-1',
        expect.objectContaining({
          sections: [
            expect.objectContaining({
              slots: [
                expect.objectContaining({
                  slotOrderInSection: 1,
                  prepSeconds: null,
                  maxPoints: 1.25,
                }),
              ],
            }),
            expect.objectContaining({
              slots: [expect.objectContaining({ slotOrderInSection: 1, maxPoints: 0.05 })],
            }),
            expect.objectContaining({
              slots: [expect.objectContaining({ slotOrderInSection: 1, maxPoints: 8.7 })],
            }),
          ],
        }),
      ),
    )
  })

  it('Wave 2A Hardening: CourseQuestionTypesPanel detects 409 QUESTION_TYPE_IN_USE via extensions.errorCode with pure Vietnamese detail, avoids duplicate archetype alert, and hides (0 lượt)', async () => {
    const deletableCandidate = makeQuestionType('qt-del', 'Phân tích tình huống', 'ORAL_STANDARD', {
      usageCount: 0,
      canDelete: true,
    })
    const lockedZeroUsage = makeQuestionType('qt-zero', 'Đọc hiểu ẩn', 'STIMULUS_MULTI_ORAL', {
      displayOrder: 2,
      usageCount: 0,
      canDelete: false,
    })

    vi.mocked(courseQuestionTypeService.list).mockResolvedValue([
      deletableCandidate,
      lockedZeroUsage,
    ])
    vi.mocked(courseQuestionTypeService.remove).mockRejectedValueOnce({
      response: {
        status: 409,
        data: {
          status: 409,
          type: 'https://oralexam.fpt.edu.vn/errors/question-type-in-use',
          detail: 'Không thể xóa cứng mục này vì đã gắn vào bộ đề.',
          extensions: { errorCode: 'QUESTION_TYPE_IN_USE' },
        },
      },
    })
    vi.mocked(courseQuestionTypeService.update).mockRejectedValueOnce({
      response: {
        status: 409,
        data: {
          status: 409,
          type: 'https://oralexam.fpt.edu.vn/errors/question-type-archetype-in-use',
          detail: 'QUESTION_TYPE_ARCHETYPE_IN_USE',
          extensions: { errorCode: 'QUESTION_TYPE_ARCHETYPE_IN_USE' },
        },
      },
    })

    render(<CourseQuestionTypesPanel courseId="course-1" courseCode="PEN401" />)
    expect(await screen.findByText('Phân tích tình huống')).toBeInTheDocument()

    // Trigger delete -> 409 with pure Vietnamese detail (no literal "đang được sử dụng"/"tham chiếu")
    fireEvent.click(screen.getByRole('button', { name: 'Xóa loại câu hỏi Phân tích tình huống' }))
    const confirmDialog = await screen.findByRole('alertdialog', {
      name: 'Xác nhận xóa loại câu hỏi',
    })
    fireEvent.click(within(confirmDialog).getByRole('button', { name: 'Xóa loại câu hỏi' }))

    expect(
      await within(confirmDialog).findByRole('button', { name: /Chuyển sang Ngừng hoạt động/i }),
    ).toBeInTheDocument()
    fireEvent.click(within(confirmDialog).getAllByRole('button', { name: 'Đóng' })[0])

    // Edit item with usageCount=0 && canDelete=false -> omits "(0 lượt)" & shows single alert on 409 archetype error
    fireEvent.click(screen.getAllByRole('button', { name: 'Sửa' })[1])
    const editDialog = await screen.findByRole('dialog', { name: 'Cập nhật loại câu hỏi' })
    expect(
      within(editDialog).getByText(/Loại câu hỏi này đang được tham chiếu\. Việc đổi/i),
    ).toBeInTheDocument()
    expect(within(editDialog).queryByText(/\(0 lượt\)/)).toBeNull()

    fireEvent.click(within(editDialog).getByRole('button', { name: 'Dạng câu hỏi' }))
    fireEvent.click(await screen.findByRole('option', { name: 'Viết bài luận văn bản' }))
    fireEvent.click(within(editDialog).getByRole('button', { name: 'Lưu thay đổi' }))

    await waitFor(() => {
      const alerts = within(editDialog).getAllByRole('alert')
      expect(alerts).toHaveLength(1)
      expect(alerts[0]).toHaveTextContent(
        'Không thể đổi kiểu bài học thuật vì loại câu hỏi này đang được câu hỏi hoặc khung đề tham chiếu.',
      )
    })
  })

  // These full-editor fixtures render several sections and re-render them on
  // each policy change. Use the same jsdom budget as the other PEN presets.
  it('PEN401 English Archetype Policy: Cloze/AudioQA/Roleplay lock VoiceOnly, hide irrelevant sub-items/follow-up/buffer controls, and switching STIMULUS_MULTI_ORAL to AUDIO_NATIVE_RUBRIC locks VoiceOnly', async () => {
    const qtCloze = makeQuestionType(
      'qt-cloze',
      'Đọc to hoàn thành từ khuyết (Part 1)',
      'ORAL_CLOZE_READ_ALOUD',
      {
        code: 'READ_ALOUD_CLOZE',
        displayOrder: 1,
      },
    )
    const qtRead = makeQuestionType(
      'qt-read',
      'Đọc hiểu & Trả lời miệng 3 câu (Part 2.1)',
      'STIMULUS_MULTI_ORAL',
      {
        code: 'READING_MULTI_ORAL',
        displayOrder: 2,
      },
    )
    const qtRoleplay = makeQuestionType(
      'qt-rp',
      'Đóng vai tình huống theo Cue Card (Part 4B)',
      'AI_ROLEPLAY',
      {
        code: 'AI_ROLEPLAY',
        displayOrder: 3,
      },
    )
    const qtAudioQa = makeQuestionType(
      'qt-aqa',
      'Nghe & Trả lời 2 câu hỏi mở rộng (Part 4C)',
      'AUDIO_PROMPT_ORAL',
      {
        code: 'AUDIO_QA',
        displayOrder: 4,
      },
    )

    vi.mocked(courseQuestionTypeService.list).mockResolvedValue([
      qtCloze,
      qtRead,
      qtRoleplay,
      qtAudioQa,
    ])
    vi.mocked(officialBlueprintService.getActive).mockResolvedValue({
      hasBlueprint: true,
      blueprint: makeBlueprint({
        courseCode: 'ENT001',
        totalQuestions: 4,
        sections: [
          {
            id: 'sec-pen',
            orderIndex: 1,
            title: 'PEN Integrated',
            description: null,
            durationMinutes: 30,
            hasStrictSlotTimers: false,
            allowSlotCarryOver: false,
            slots: [
              makeSlot(1, {
                id: 'slot-cloze',
                sectionId: 'sec-pen',
                questionTypeId: 'qt-cloze',
                questionTypeName: qtCloze.name,
                archetypeCode: 'ORAL_CLOZE_READ_ALOUD',
                maxPoints: 2.5,
                gradingMode: 'AUDIO_NATIVE_RUBRIC',
                inputMode: 'VoiceOnly',
                prepSeconds: 30,
              }),
              makeSlot(2, {
                id: 'slot-read',
                sectionId: 'sec-pen',
                slotOrderInSection: 2,
                questionTypeId: 'qt-read',
                questionTypeName: qtRead.name,
                archetypeCode: 'STIMULUS_MULTI_ORAL',
                maxPoints: 2.5,
                gradingMode: 'TRANSCRIPT_RUBRIC',
                inputMode: 'VoiceWithTranscriptEdit',
                transcriptBufferSeconds: 60,
                minSubItems: 3,
                maxSubItems: 3,
              }),
              makeSlot(3, {
                id: 'slot-rp',
                sectionId: 'sec-pen',
                slotOrderInSection: 3,
                questionTypeId: 'qt-rp',
                questionTypeName: qtRoleplay.name,
                archetypeCode: 'AI_ROLEPLAY',
                maxPoints: 2.5,
                gradingMode: 'AUDIO_NATIVE_RUBRIC',
                inputMode: 'VoiceOnly',
                hasFollowUp: true,
                maxFollowUpQuestions: 2,
                prepSeconds: 30,
              }),
              makeSlot(4, {
                id: 'slot-aqa',
                sectionId: 'sec-pen',
                slotOrderInSection: 4,
                questionTypeId: 'qt-aqa',
                questionTypeName: qtAudioQa.name,
                archetypeCode: 'AUDIO_PROMPT_ORAL',
                maxPoints: 2.5,
                gradingMode: 'AUDIO_NATIVE_RUBRIC',
                inputMode: 'VoiceOnly',
                minSubItems: 2,
                maxSubItems: 2,
                keepStimulusVisible: false,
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

    render(<OfficialBlueprintEditorPanel courseId="course-1" courseCode="ENT001" />)
    expect(await screen.findByText(/Tổng điểm: 10\.0 \/ 10đ/)).toBeInTheDocument()

    expect(screen.getAllByLabelText('Tối thiểu')).toHaveLength(2)
    expect(screen.getAllByLabelText('Tối đa')).toHaveLength(2)
    fireEvent.change(screen.getByLabelText('Tổng số từ khuyết'), { target: { value: '5' } })
    fireEvent.change(screen.getByLabelText('Số đoạn văn'), { target: { value: '2' } })
    const recordings = screen.getByLabelText('Số lần ghi âm lại mỗi từ')
    expect(recordings).toHaveValue(1)
    fireEvent.change(recordings, { target: { value: '0' } })
    const playback = screen.getAllByText('Nghe lại bản ghi')
    expect(playback).toHaveLength(4)
    expect(playback[0]).toHaveAttribute('aria-checked', 'true')
    fireEvent.click(playback[0])

    // Only Slot 3 (AI_ROLEPLAY) renders Câu hỏi phụ checkbox — Cloze, Reading, AudioQA do NOT!
    expect(screen.getAllByText(/^Câu hỏi phụ$/i)).toHaveLength(1)

    // Cloze, Roleplay, AudioQA lock VoiceOnly (3 locked boxes); only Slot 2 (currently TRANSCRIPT_RUBRIC) has Chế độ trả lời select + buffer input
    expect(screen.queryByText(/VoiceOnly/)).toBeNull()
    expect(screen.getAllByLabelText('Chế độ trả lời')).toHaveLength(1)
    const buffers = screen.getAllByLabelText('Thời gian sửa (giây)')
    expect(buffers.filter((field) => !field.hasAttribute('disabled'))).toHaveLength(1)
    expect(buffers.length).toBeGreaterThan(1)

    // Cloze hides Giữ ngữ liệu checkbox (only Reading & Roleplay have it -> 2 checkboxes)
    const materialSwitches = screen.getAllByText('Hiện tài liệu khi trả lời')
    expect(materialSwitches).toHaveLength(2)
    for (const toggle of materialSwitches) {
      expect(toggle).toHaveAttribute(
        'title',
        'Cho phép sinh viên tiếp tục xem đoạn văn, hình ảnh hoặc nội dung tham khảo trong khi ghi âm.',
      )
    }
    // AudioQA shows locked hidden-text badge
    expect(
      screen.getByText('Sinh viên chỉ nghe câu hỏi, không xem nội dung văn bản.'),
    ).toBeInTheDocument()

    // Switch Slot 2 (READING_MULTI_ORAL) gradingMode -> AUDIO_NATIVE_RUBRIC: immediately locks VoiceOnly and hides select + buffer!
    const gradingSelects = screen.getAllByLabelText('Phương thức chấm') as HTMLButtonElement[]
    fireEvent.click(gradingSelects[0])
    expect(await screen.findByRole('option', { name: /Chấm theo văn bản/ })).toHaveTextContent(
      'AI chấm nội dung bản chép lời',
    )
    const audioOption = screen.getByRole('option', { name: /Chấm theo âm thanh/ })
    expect(audioOption).toHaveTextContent('AI dùng bản ghi và bản chép lời')
    fireEvent.click(audioOption)
    expect(screen.queryByLabelText('Chế độ trả lời')).toBeNull()
    for (const buffer of screen.getAllByLabelText('Thời gian sửa (giây)'))
      expect(buffer).toBeDisabled()
    expect(screen.queryByText(/VoiceOnly/)).toBeNull()

    fireEvent.click(screen.getByText('Lưu khung đề', { selector: 'button[type="submit"]' }))
    await waitFor(() =>
      expect(officialBlueprintService.save).toHaveBeenCalledWith(
        'course-1',
        expect.objectContaining({
          sections: [
            expect.objectContaining({
              slots: [
                expect.objectContaining({
                  slotOrderInSection: 1,
                  inputMode: 'VoiceOnly',
                  transcriptBufferSeconds: null,
                  hasFollowUp: false,
                  gradingMode: 'AUDIO_NATIVE_RUBRIC',
                  keepStimulusVisible: true,
                  maxReRecordings: 0,
                  allowRecordingPlayback: false,
                  minSubItems: 5,
                  maxSubItems: 5,
                  itemGroups: [
                    expect.objectContaining({ code: 'CLOZE', count: 5, passageCount: 2 }),
                  ],
                }),
                expect.objectContaining({
                  slotOrderInSection: 2,
                  inputMode: 'VoiceOnly',
                  transcriptBufferSeconds: null,
                  gradingMode: 'AUDIO_NATIVE_RUBRIC',
                }),
                expect.objectContaining({
                  slotOrderInSection: 3,
                  inputMode: 'VoiceOnly',
                  hasFollowUp: true,
                  maxFollowUpQuestions: 2,
                  gradingMode: 'AUDIO_NATIVE_RUBRIC',
                }),
                expect.objectContaining({
                  slotOrderInSection: 4,
                  inputMode: 'VoiceOnly',
                  hasFollowUp: false,
                  gradingMode: 'AUDIO_NATIVE_RUBRIC',
                  keepStimulusVisible: false,
                }),
              ],
            }),
          ],
        }),
      ),
    )
  }, 15_000)

  it('hides CLO, Difficulty, and Bloom on English courses while keeping them on SE courses, and auto-rebalances sibling slot durations in multi-slot sections', async () => {
    const qtRead = makeQuestionType('qt-read', 'Đọc hiểu & Trả lời miệng', 'STIMULUS_MULTI_ORAL', {
      code: 'READING_MULTI_ORAL',
    })
    const qtListen = makeQuestionType('qt-listen', 'Nghe & Trả lời miệng', 'STIMULUS_MULTI_ORAL', {
      code: 'LISTENING_SPEAKING',
    })
    const qtRepro = makeQuestionType('qt-repro', 'Trình bày lại bài viết', 'ORAL_REPRODUCTION', {
      code: 'ORAL_REPRODUCTION',
    })
    const qtRoleplay = makeQuestionType('qt-role', 'Đóng vai AI', 'AI_ROLEPLAY', {
      code: 'AI_ROLEPLAY',
    })
    const qtAudioQa = makeQuestionType('qt-aqa', 'Nghe câu hỏi & Trả lời', 'AUDIO_PROMPT_ORAL', {
      code: 'AUDIO_QA',
    })
    const qtWriting = makeQuestionType('qt-write', 'Viết luận', 'TEXT_WRITING', {
      code: 'ENGLISH_WRITING',
    })

    vi.mocked(courseQuestionTypeService.list).mockResolvedValue([
      qtRead,
      qtListen,
      qtWriting,
      qtRepro,
      qtRoleplay,
      qtAudioQa,
    ])
    vi.mocked(officialBlueprintService.getActive).mockResolvedValue({
      hasBlueprint: true,
      blueprint: makeBlueprint({
        courseCode: 'ENT001',
        durationMinutes: 55,
        totalQuestions: 6,
        sections: [
          {
            id: 'sec-2',
            orderIndex: 1,
            title: 'Part 2: Read, Listen and Answer',
            description: null,
            durationMinutes: 17,
            hasStrictSlotTimers: true,
            allowSlotCarryOver: false,
            slots: [
              makeSlot(1, {
                id: 'slot-2-1',
                sectionId: 'sec-2',
                slotOrderInSection: 1,
                questionTypeId: 'qt-read',
                questionTypeName: qtRead.name,
                archetypeCode: 'STIMULUS_MULTI_ORAL',
                gradingMode: 'AUDIO_NATIVE_RUBRIC',
                inputMode: 'VoiceOnly',
                maxPoints: 1.2,
                durationSeconds: 420,
                prepSeconds: 240,
                minSubItems: 3,
                maxSubItems: 3,
                cloId: null,
                bloomLevel: null,
              }),
              makeSlot(2, {
                id: 'slot-2-2',
                sectionId: 'sec-2',
                slotOrderInSection: 2,
                questionTypeId: 'qt-listen',
                questionTypeName: qtListen.name,
                archetypeCode: 'STIMULUS_MULTI_ORAL',
                gradingMode: 'AUDIO_NATIVE_RUBRIC',
                inputMode: 'VoiceOnly',
                maxPoints: 2.8,
                durationSeconds: 600,
                prepSeconds: 60,
                minSubItems: 5,
                maxSubItems: 5,
                maxAudioPlays: 2,
                cloId: null,
                bloomLevel: null,
              }),
            ],
          },
          {
            id: 'sec-3',
            orderIndex: 2,
            title: 'Part 3: Writing',
            description: null,
            durationMinutes: 30,
            hasStrictSlotTimers: true,
            allowSlotCarryOver: false,
            slots: [
              makeSlot(3, {
                id: 'slot-3-1',
                sectionId: 'sec-3',
                slotOrderInSection: 1,
                questionTypeId: 'qt-write',
                questionTypeName: qtWriting.name,
                archetypeCode: 'TEXT_WRITING',
                gradingMode: 'TEXT_RUBRIC',
                inputMode: 'VoiceOnly',
                maxPoints: 4.0,
                durationSeconds: 1800,
                prepSeconds: null,
                cloId: null,
                bloomLevel: null,
              }),
            ],
          },
          {
            id: 'sec-4',
            orderIndex: 3,
            title: 'Part 4: Speaking',
            description: null,
            durationMinutes: 8,
            hasStrictSlotTimers: true,
            allowSlotCarryOver: false,
            slots: [
              makeSlot(4, {
                id: 'slot-4-1',
                sectionId: 'sec-4',
                slotOrderInSection: 1,
                questionTypeId: 'qt-repro',
                questionTypeName: qtRepro.name,
                archetypeCode: 'ORAL_REPRODUCTION',
                gradingMode: 'CROSS_BLOCK_CHECK',
                inputMode: 'VoiceOnly',
                maxPoints: 0.4,
                durationSeconds: 120,
                prepSeconds: 30,
                contextSourceSlotId: 'slot-3-1',
                contextSourceGlobalOrderIndex: 3,
                keepStimulusVisible: false,
                cloId: null,
                bloomLevel: null,
              }),
              makeSlot(5, {
                id: 'slot-4-2',
                sectionId: 'sec-4',
                slotOrderInSection: 2,
                questionTypeId: 'qt-role',
                questionTypeName: qtRoleplay.name,
                archetypeCode: 'AI_ROLEPLAY',
                gradingMode: 'AUDIO_NATIVE_RUBRIC',
                inputMode: 'VoiceOnly',
                maxPoints: 0.8,
                durationSeconds: 240,
                prepSeconds: 30,
                hasFollowUp: true,
                maxFollowUpQuestions: 2,
                cloId: null,
                bloomLevel: null,
              }),
              makeSlot(6, {
                id: 'slot-4-3',
                sectionId: 'sec-4',
                slotOrderInSection: 3,
                questionTypeId: 'qt-aqa',
                questionTypeName: qtAudioQa.name,
                archetypeCode: 'AUDIO_PROMPT_ORAL',
                gradingMode: 'AUDIO_NATIVE_RUBRIC',
                inputMode: 'VoiceOnly',
                maxPoints: 0.8,
                durationSeconds: 120,
                prepSeconds: null,
                minSubItems: 2,
                maxSubItems: 2,
                keepStimulusVisible: false,
                cloId: null,
                bloomLevel: null,
              }),
            ],
          },
        ],
      }),
    })
    vi.mocked(officialBlueprintService.save).mockResolvedValue({
      blueprint: makeBlueprint({ courseCode: 'ENT001' }),
      createdNewVersion: false,
      previousStructureId: null,
    })

    const { unmount } = render(
      <OfficialBlueprintEditorPanel courseId="course-1" courseCode="ENT001" />,
    )
    expect(await screen.findByText(/Tổng điểm: 10\.0 \/ 10đ/)).toBeInTheDocument()

    // English course hides CLO, Difficulty, Bloom selectors and uses Part-level duration only
    expect(screen.queryByLabelText('CLO mục tiêu')).toBeNull()
    expect(screen.queryByLabelText('Độ khó')).toBeNull()
    expect(screen.queryByLabelText('Mức Bloom')).toBeNull()
    expect(screen.queryByLabelText(/Thời lượng cứng vị trí/i)).toBeNull()
    expect(screen.getAllByLabelText(/Hướng dẫn chấm điểm/i).length).toBeGreaterThanOrEqual(1)

    // Switch to Part 4 tab cleanly
    const speaking = screen.getByText(/Part 4: Speaking/i, { selector: 'button span' }).closest('button')
    if (!speaking) throw new Error('Missing speaking section')
    expect(speaking).toHaveAccessibleName(/Part 4: Speaking/i)
    fireEvent.click(speaking)
    expect(screen.getAllByLabelText('Loại câu hỏi').length).toBeGreaterThanOrEqual(3)

    // Save sends null cloId, null bloomLevel, and Part-only timing (hasStrictSlotTimers=false, durationSeconds=null)
    fireEvent.click(screen.getByText('Lưu khung đề', { selector: 'button[type="submit"]' }))
    await waitFor(() =>
      expect(officialBlueprintService.save).toHaveBeenCalledWith(
        'course-1',
        expect.objectContaining({
          sections: expect.arrayContaining([
            expect.objectContaining({
              orderIndex: 1,
              hasStrictSlotTimers: false,
              slots: expect.arrayContaining([
                expect.objectContaining({
                  slotOrderInSection: 1,
                  cloId: null,
                  bloomLevel: null,
                  durationSeconds: null,
                  prepSeconds: null,
                }),
                expect.objectContaining({
                  slotOrderInSection: 2,
                  cloId: null,
                  bloomLevel: null,
                  durationSeconds: null,
                  prepSeconds: null,
                }),
              ]),
            }),
            expect.objectContaining({
              orderIndex: 3,
              hasStrictSlotTimers: false,
              slots: expect.arrayContaining([
                expect.objectContaining({
                  slotOrderInSection: 1,
                  durationSeconds: null,
                  prepSeconds: null,
                }),
                expect.objectContaining({
                  slotOrderInSection: 2,
                  durationSeconds: null,
                  prepSeconds: null,
                }),
                expect.objectContaining({
                  slotOrderInSection: 3,
                  durationSeconds: null,
                  prepSeconds: null,
                }),
              ]),
            }),
          ]),
        }),
      ),
    )

    // Verify SE course (SWP391) still shows CLO, Difficulty, Bloom
    unmount()
    const qtOral = makeQuestionType('qt-oral', 'Vấn đáp lý thuyết', 'ORAL_STANDARD', {
      code: 'THEORY',
    })
    vi.mocked(courseQuestionTypeService.list).mockResolvedValue([qtOral])
    vi.mocked(officialBlueprintService.getActive).mockResolvedValue({
      hasBlueprint: true,
      blueprint: makeBlueprint({
        courseCode: 'SWP391',
        sections: [
          {
            id: 'sec-se',
            orderIndex: 1,
            title: 'Lý thuyết',
            description: null,
            durationMinutes: 10,
            hasStrictSlotTimers: false,
            allowSlotCarryOver: false,
            slots: [
              makeSlot(1, { id: 'slot-se-1', sectionId: 'sec-se', questionTypeId: 'qt-oral' }),
            ],
          },
        ],
      }),
    })
    render(<OfficialBlueprintEditorPanel courseId="course-se" courseCode="SWP391" />)
    expect(await screen.findByLabelText('CLO mục tiêu')).toBeInTheDocument()
    expect(screen.getByLabelText('Độ khó')).toBeInTheDocument()
    expect(screen.getByLabelText('Mức Bloom')).toBeInTheDocument()
  }, 15_000)

  it('keeps slot notes <details> open when clearing text instead of collapsing mid-edit', async () => {
    const qtOral = makeQuestionType('qt-oral', 'Vấn đáp lý thuyết', 'ORAL_STANDARD', {
      code: 'THEORY',
    })
    vi.mocked(courseQuestionTypeService.list).mockResolvedValue([qtOral])
    vi.mocked(officialBlueprintService.getActive).mockResolvedValue({
      hasBlueprint: true,
      blueprint: makeBlueprint({
        courseCode: 'SWP391',
        sections: [
          {
            id: 'sec-notes',
            orderIndex: 1,
            title: 'Phần 1',
            description: null,
            durationMinutes: 10,
            hasStrictSlotTimers: false,
            allowSlotCarryOver: false,
            slots: [
              makeSlot(1, {
                id: 'slot-notes-1',
                sectionId: 'sec-notes',
                questionTypeId: 'qt-oral',
                scoringRuleNotes: 'Ghi chú ban đầu',
              }),
            ],
          },
        ],
      }),
    })

    render(<OfficialBlueprintEditorPanel courseId="course-notes" courseCode="SWP391" />)
    const notesTextarea = (await screen.findByLabelText(
      'Hướng dẫn chấm (Tùy chọn)',
    )) as HTMLTextAreaElement
    expect(await screen.findByText('Tiêu chí chấm chung của phần')).toBeInTheDocument()
    expect(notesTextarea).not.toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: /^Câu 1\s*5\.0đ/ }))
    expect(notesTextarea).toBeVisible()
    expect(screen.queryByText('Tiêu chí chấm riêng của câu')).not.toBeInTheDocument()
    const detailsEl = notesTextarea.closest('details')
    expect(detailsEl?.open).toBe(true)

    fireEvent.change(notesTextarea, { target: { value: '' } })
    expect(notesTextarea.value).toBe('')
    expect(detailsEl?.open).toBe(true)
  })

  it('OfficialBlueprintEditorPanel previews Cloze passageCount, initializes defaultMinSubItems on switch, and focuses visible Cloze input on invalid rules', async () => {
    const qtOral = makeQuestionType('qt-oral', 'Vấn đáp chuẩn', 'ORAL_STANDARD', {
      displayOrder: 1,
    })
    const qtCloze = makeQuestionType('qt-cloze', 'Đọc to điền khuyết', 'ORAL_CLOZE_READ_ALOUD', {
      code: 'READ_ALOUD_CLOZE',
      displayOrder: 2,
    })
    vi.mocked(courseQuestionTypeService.list).mockResolvedValue([qtOral, qtCloze])

    const clozePreviewBp = makeBlueprint({
      id: 'bp-cloze-preview',
      courseCode: 'PEN401',
      name: 'Khung đề Cloze Preview',
      totalQuestions: 1,
      sections: [
        {
          id: 'sec-1',
          orderIndex: 1,
          title: 'Phần 1',
          description: null,
          durationMinutes: 10,
          hasStrictSlotTimers: false,
          allowSlotCarryOver: false,
          slots: [
            makeSlot(1, {
              id: 'slot-cloze-preview',
              questionTypeId: 'qt-cloze',
              questionTypeName: qtCloze.name,
              archetypeCode: 'ORAL_CLOZE_READ_ALOUD',
              gradingMode: 'AUDIO_NATIVE_RUBRIC',
              maxPoints: 10,
              minSubItems: 5,
              maxSubItems: 5,
              itemGroups: [
                {
                  code: 'CLOZE',
                  label: 'Đọc từ khuyết',
                  count: 5,
                  weight: 1,
                  passageCount: 2,
                },
              ],
            }),
          ],
        },
      ],
    })

    const initialStandardBp = makeBlueprint({
      id: 'bp-switch-1',
      courseCode: 'PEN401',
      name: 'Khung đề chuyển đổi',
      totalQuestions: 1,
      sections: [
        {
          id: 'sec-1',
          orderIndex: 1,
          title: 'Phần 1',
          description: null,
          durationMinutes: 10,
          hasStrictSlotTimers: false,
          allowSlotCarryOver: false,
          slots: [makeSlot(1, { maxPoints: 10 })],
        },
      ],
    })

    vi.mocked(officialBlueprintService.listVersions).mockResolvedValue([
      {
        id: 'bp-cloze-preview',
        version: 1,
        name: 'Khung đề Cloze Preview',
        courseId: 'course-1',
        parentStructureId: null,
        sectionCount: 1,
        totalQuestions: 1,
        durationMinutes: 10,
        requiredSetCount: 5,
        isActive: true,
        isReferenced: false,
        createdAt: '2026-12-01T00:00:00Z',
      },
    ])
    vi.mocked(officialBlueprintService.getVersion).mockResolvedValue(clozePreviewBp)
    vi.mocked(officialBlueprintService.getActive).mockResolvedValue({
      hasBlueprint: true,
      blueprint: initialStandardBp,
    })
    vi.mocked(officialBlueprintService.save).mockResolvedValue({
      blueprint: initialStandardBp,
      createdNewVersion: false,
      previousStructureId: null,
    })

    const { unmount } = render(
      <OfficialBlueprintEditorPanel courseId="course-1" courseCode="PEN401" />,
    )
    expect(await screen.findByText(/Tổng điểm: 10\.0 \/ 10đ/)).toBeInTheDocument()

    // 1. Preview version dialog renders Cloze passageCount chip cleanly
    fireEvent.click(screen.getByRole('button', { name: /Lịch sử phiên bản \(1\)/i }))
    fireEvent.click(await screen.findByRole('button', { name: /Xem chi tiết/i }))
    const previewDialog = await screen.findByRole('dialog', {
      name: /Khung đề v1: Khung đề Cloze Preview/i,
    })
    expect(within(previewDialog).getByText('Đọc từ khuyết · 2 đoạn · 5 từ')).toBeInTheDocument()
    fireEvent.click(within(previewDialog).getByRole('button', { name: 'Đóng' }))

    // 2. Switching slot to ORAL_CLOZE_READ_ALOUD initializes from meta.defaultMinSubItems (1)
    fireEvent.click(screen.getByLabelText('Loại câu hỏi'))
    fireEvent.click(await screen.findByRole('option', { name: /Đọc to điền khuyết/ }))

    expect(screen.getByLabelText('Số đoạn văn')).toHaveValue(1)
    expect(screen.getByLabelText('Tổng số từ khuyết')).toHaveValue(1)
    fireEvent.click(screen.getByRole('button', { name: /Lưu khung đề/i }))
    await waitFor(() =>
      expect(officialBlueprintService.save).toHaveBeenCalledWith(
        'course-1',
        expect.objectContaining({
          sections: [
            expect.objectContaining({
              slots: [
                expect.objectContaining({
                  minSubItems: 1,
                  maxSubItems: 1,
                  itemGroups: [
                    expect.objectContaining({ code: 'CLOZE', count: 1, passageCount: 1 }),
                  ],
                }),
              ],
            }),
          ],
        }),
      ),
    )

    // 3. Invalid Cloze group focuses visible #slot-cloze-passageCount-... instead of missing #slot-min-sub-...
    unmount()
    const invalidClozeBp = makeBlueprint({
      id: 'bp-cloze-invalid',
      courseCode: 'PEN401',
      name: 'Khung đề Cloze lỗi',
      totalQuestions: 1,
      sections: [
        {
          id: 'sec-1',
          orderIndex: 1,
          title: 'Phần 1',
          description: null,
          durationMinutes: 10,
          hasStrictSlotTimers: false,
          allowSlotCarryOver: false,
          slots: [
            makeSlot(1, {
              id: 'slot-cloze-bad',
              questionTypeId: 'qt-cloze',
              questionTypeName: qtCloze.name,
              archetypeCode: 'ORAL_CLOZE_READ_ALOUD',
              gradingMode: 'AUDIO_NATIVE_RUBRIC',
              maxPoints: 10,
              minSubItems: 2,
              maxSubItems: 2,
              itemGroups: [
                {
                  code: 'CLOZE',
                  label: 'Đọc từ khuyết',
                  count: 2,
                  weight: 1,
                  passageCount: 3,
                },
              ],
            }),
          ],
        },
      ],
    })
    vi.mocked(officialBlueprintService.getActive).mockResolvedValue({
      hasBlueprint: true,
      blueprint: invalidClozeBp,
    })

    render(<OfficialBlueprintEditorPanel courseId="course-1" courseCode="PEN401" />)
    expect(await screen.findByLabelText('Số đoạn văn')).toHaveValue(3)
    expect(document.querySelector('[id^="slot-min-sub-"]')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: /Lưu khung đề/i }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Số đoạn phải từ 1 đến tổng số từ.')
    await waitFor(() => {
      expect(document.activeElement?.id).toMatch(/^slot-cloze-passageCount-/)
    })
    expect(officialBlueprintService.save).toHaveBeenCalledTimes(1)
  })

  it('defaults PEN roleplay to audio and text, hides recording limits and saves the response mode and rubric', async () => {
    const qtCloze = makeQuestionType('qt-cloze', 'Đọc từ khuyết (Part 1)', 'ORAL_CLOZE_READ_ALOUD', {
      code: 'READ_ALOUD_CLOZE',
    })
    const qtRead = makeQuestionType('qt-read', 'Đọc hiểu 3 câu (Part 2.1)', 'STIMULUS_MULTI_ORAL', {
      code: 'READING_MULTI_ORAL',
    })
    const qtListen = makeQuestionType('qt-listen', 'Nghe hiểu 5 câu (Part 2.2)', 'STIMULUS_MULTI_ORAL', {
      code: 'LISTENING_SPEAKING',
    })
    const qtWrite = makeQuestionType('qt-write', 'Viết luận 2 đoạn (Part 3)', 'TEXT_WRITING', {
      code: 'ENGLISH_WRITING',
    })
    const qtRepro = makeQuestionType('qt-repro', 'Trình bày lại Part 3 (Part 4A)', 'ORAL_REPRODUCTION', {
      code: 'ORAL_REPRODUCTION',
    })
    const qtRole = makeQuestionType('qt-role', 'Đóng vai AI (Part 4B)', 'AI_ROLEPLAY', {
      code: 'AI_ROLEPLAY',
    })
    const qtAudioQa = makeQuestionType('qt-aqa', 'Nghe & Trả lời 2 câu (Part 4C)', 'AUDIO_PROMPT_ORAL', {
      code: 'AUDIO_QA',
    })

    vi.mocked(courseQuestionTypeService.list).mockResolvedValue([
      qtCloze,
      qtRead,
      qtListen,
      qtWrite,
      qtRepro,
      qtRole,
      qtAudioQa,
    ])
    vi.mocked(officialBlueprintService.getActive).mockResolvedValue({
      hasBlueprint: false,
      blueprint: null,
    })
    vi.mocked(officialBlueprintService.save).mockResolvedValue({
      createdNewVersion: false,
      previousStructureId: null,
      blueprint: makeBlueprint({ courseCode: 'ENT104' }),
    })

    render(<OfficialBlueprintEditorPanel courseId="course-ent" courseCode="ENT104" />)
    const presetBtn = await screen.findByRole('button', {
      name: /Áp mẫu PEN chuẩn \(4 Phần · 8 Vị trí · 60p\)/i,
    })
    fireEvent.click(presetBtn)

    expect(await screen.findByText(/Tổng điểm: 10(?:\.0+)? \/ 10đ/)).toBeInTheDocument()
    for (const label of ['4 phần', '8 câu', '60 phút']) expect(screen.getAllByText(label).length).toBeGreaterThan(0)
    const label = screen.getByText<HTMLLabelElement>('Phản hồi của AI', { selector: 'label' })
    const mode = label.control
    if (!(mode instanceof HTMLSelectElement)) throw new Error('Missing AI response mode selector')
    expect(mode).toHaveAccessibleName('Phản hồi của AI')
    expect(mode).toHaveValue('AUDIO_AND_TEXT')
    fireEvent.change(mode, { target: { value: 'TEXT_ONLY' } })
    expect(mode).toHaveValue('TEXT_ONLY')
    expect(screen.queryByText(/^Câu hỏi phụ$/)).toBeNull()
    fireEvent.change(mode, { target: { value: 'AUDIO_ONLY' } })
    expect(mode).toHaveValue('AUDIO_ONLY')
    fireEvent.change(mode, { target: { value: 'AUDIO_AND_TEXT' } })
    expect(screen.queryByText(/Số lần ghi âm( lại)? mỗi lượt hội thoại/, { selector: 'label' })).toBeNull()

    const save = screen.getByText('Lưu khung đề', { selector: 'button[type="submit"]' })
    expect(save).toBeVisible()
    fireEvent.click(save)
    await waitFor(() => expect(officialBlueprintService.save).toHaveBeenCalledTimes(1))

    const [, payload] = vi.mocked(officialBlueprintService.save).mock.calls[0]
    expect(payload.sections).toHaveLength(4)
    expect(payload.sections.map((s) => s.durationMinutes)).toEqual([5, 17, 30, 8])
    // Part 1: 2 Cloze slots (5..5 items, 1 re-recording, no section rubric)
    expect(payload.sections[0].rubric).toBeNull()
    expect(payload.sections[0].slots[0]).toEqual(
      expect.objectContaining({
        minSubItems: 5,
        maxSubItems: 5,
        maxReRecordings: 1,
        allowRecordingPlayback: true,
      }),
    )
    // Part 2: Monologue 4-criteria CEFR rubric
    expect(payload.sections[1].rubric?.criteria).toHaveLength(4)
    // Part 3: PEN Writing 4-criteria rubric, maxReRecordings=0, allowRecordingPlayback=false
    expect(payload.sections[2].rubric?.criteria).toHaveLength(4)
    expect(payload.sections[2].slots[0]).toEqual(
      expect.objectContaining({
        maxReRecordings: 0,
        allowRecordingPlayback: false,
      }),
    )
    // Automatic Roleplay uses a single sealed answer per turn and a five-criterion Interactive rubric.
    expect(payload.sections[3].rubric?.criteria).toHaveLength(4)
    expect(payload.sections[3].slots[1]).toEqual(
      expect.objectContaining({
        maxReRecordings: 0,
        roleplayRules: expect.objectContaining({ responseMode: 'AUDIO_AND_TEXT' }),
        allowRecordingPlayback: false,
        hasFollowUp: true,
        maxFollowUpQuestions: 2,
        rubric: expect.objectContaining({
          criteria: expect.arrayContaining([
            expect.objectContaining({ criterionName: 'Interaction' }),
          ]),
        }),
      }),
    )
    expect(payload.sections[3].slots[1].rubric?.criteria).toHaveLength(5)
  }, 15_000)

  it('preserves editable recording limits on a legacy AI_ROLEPLAY blueprint without a response mode', async () => {
    const qtRole = makeQuestionType('qt-role', 'Đóng vai AI (Part 4B)', 'AI_ROLEPLAY', {
      code: 'AI_ROLEPLAY',
    })
    vi.mocked(courseQuestionTypeService.list).mockResolvedValue([qtRole])
    const savedRoleplayBp = makeBlueprint({
      id: 'bp-roleplay-2',
      courseCode: 'PEN401',
      name: 'Khung đề Roleplay 2 lượt',
      totalQuestions: 1,
      sections: [
        {
          id: 'sec-rp',
          orderIndex: 1,
          title: 'Phần 4B Đóng vai',
          description: null,
          durationMinutes: 8,
          hasStrictSlotTimers: false,
          allowSlotCarryOver: false,
          rubric: {
            name: 'Roleplay Rubric',
            totalMaxScore: 10,
            criteria: [
              { criterionName: 'Interaction', description: 'Interactive fluency', maxScore: 5, weight: 0.5, orderIndex: 1 },
              { criterionName: 'Task Completion', description: 'Completes cues', maxScore: 5, weight: 0.5, orderIndex: 2 },
            ],
          },
          slots: [
            makeSlot(1, {
              id: 'slot-rp-1',
              questionTypeId: 'qt-role',
              questionTypeName: qtRole.name,
              archetypeCode: 'AI_ROLEPLAY',
              gradingMode: 'AUDIO_NATIVE_RUBRIC',
              maxPoints: 10,
              maxReRecordings: 2,
              allowRecordingPlayback: true,
              hasFollowUp: true,
              maxFollowUpQuestions: 2,
            }),
          ],
        },
      ],
    })
    vi.mocked(officialBlueprintService.getActive).mockResolvedValue({
      hasBlueprint: true,
      blueprint: savedRoleplayBp,
    })
    vi.mocked(officialBlueprintService.save).mockResolvedValue({
      createdNewVersion: false,
      previousStructureId: null,
      blueprint: savedRoleplayBp,
    })

    render(<OfficialBlueprintEditorPanel courseId="course-pen" courseCode="PEN401" />)

    const reRecordInput = await screen.findByLabelText('Số lần ghi âm lại mỗi lượt hội thoại')
    expect(reRecordInput).not.toBeDisabled()
    expect(reRecordInput).toHaveValue(2)

    fireEvent.change(reRecordInput, { target: { value: '1' } })
    expect(reRecordInput).toHaveValue(1)

    fireEvent.click(screen.getByRole('button', { name: /Lưu khung đề/i }))
    await waitFor(() => expect(officialBlueprintService.save).toHaveBeenCalledTimes(1))

    const [, payload] = vi.mocked(officialBlueprintService.save).mock.calls[0]
    expect(payload.sections[0].slots[0]).toEqual(
      expect.objectContaining({
        maxReRecordings: 1,
        allowRecordingPlayback: true,
      }),
    )
  })
})
