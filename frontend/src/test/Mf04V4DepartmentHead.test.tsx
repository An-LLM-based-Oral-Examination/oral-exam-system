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
        slots: [
          makeSlot(1, { maxPoints: 5 }),
          makeSlot(2, { maxPoints: 5 }),
        ],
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
    const createdType = makeQuestionType('qt-2', 'Đọc thông báo & Nghe hội thoại', 'STIMULUS_MULTI_ORAL', {
      displayOrder: 2,
    })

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
    const archetypeSelect = within(createDialog).getByLabelText(
      /Kiểu bài học thuật chuẩn/i,
    ) as HTMLSelectElement
    expect(archetypeSelect.options).toHaveLength(7)
    expect(archetypeSelect.value).toBe('ORAL_STANDARD')

    fireEvent.change(within(createDialog).getByLabelText(/Tên loại câu hỏi/i), {
      target: { value: 'Đọc thông báo & Nghe hội thoại' },
    })
    fireEvent.change(archetypeSelect, { target: { value: 'STIMULUS_MULTI_ORAL' } })
    expect(
      within(createDialog).getByText(/Bài đọc, tình huống hoặc file nghe R2/i),
    ).toBeInTheDocument()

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
    expect(
      within(editDialog).getByText(/đang được tham chiếu \(4 lượt\)/i),
    ).toBeInTheDocument()
    fireEvent.change(within(editDialog).getByLabelText(/Kiểu bài học thuật chuẩn/i), {
      target: { value: 'TEXT_WRITING' },
    })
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
          slots: [
            makeSlot(1, { maxPoints: 10, durationSeconds: 120 }),
          ],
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
          slots: [
            makeSlot(1, { maxPoints: 10, durationSeconds: 45 }),
          ],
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
    expect(await screen.findByText(/Tổng trọng số: 10\.00 \/ 10\.00 đ/)).toBeInTheDocument()
    // Explicit absolute hard-timer section hint
    expect(
      screen.getByText(/Phần thi là đồng hồ cứng tuyệt đối — không chuyển giờ dư sang Phần sau/i),
    ).toBeInTheDocument()
    // The head can set the child-question range, while advanced media controls stay absent.
    expect(screen.getByLabelText('Tối thiểu')).toHaveValue(0)
    expect(screen.getByLabelText('Tối đa')).toHaveValue(0)
    expect(screen.queryByText(/Kèm tệp âm thanh ngữ liệu/i)).toBeNull()
    expect(screen.getByLabelText(/Thời lượng cứng vị trí/i)).toHaveValue(120)

    // The pinned one-slot Section starts with its own strict timer.
    const strictToggle = screen.getByLabelText(/Đồng hồ cứng theo từng Vị trí — Phần 1/i)
    expect(strictToggle).toBeChecked()

    expect(screen.queryByLabelText(/Chuyển giờ dư sang Vị trí tiếp theo trong Phần 1/i)).toBeNull()
    expect(screen.getByText('Tổng giờ vị trí: 120s / 120s')).toBeInTheDocument()

    // Exceed section budget (130 > 120) -> blocked client-side
    const durationInputs = screen.getAllByLabelText(/Thời lượng cứng vị trí/i)
    fireEvent.change(durationInputs[0], { target: { value: '130' } })
    expect(screen.getByText('Tổng giờ vị trí: 130s / 120s')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Lưu Khung đề thi thật/i }))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      /Tổng thời lượng các vị trí \(130 giây\) vượt quá giới hạn thời lượng của Phần \(120 giây \/ 2 phút\)/i,
    )
    expect(officialBlueprintService.save).not.toHaveBeenCalled()

    // Set < 15s -> blocked client-side
    fireEvent.change(durationInputs[0], { target: { value: '10' } })
    fireEvent.click(screen.getByRole('button', { name: /Lưu Khung đề thi thật/i }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/từ 15 giây trở lên/i)
    expect(officialBlueprintService.save).not.toHaveBeenCalled()

    // Valid budget (45 <= 120) -> saves with strict timer.
    fireEvent.change(durationInputs[0], { target: { value: '45' } })
    fireEvent.click(screen.getByRole('button', { name: /Lưu Khung đề thi thật/i }))
    await waitFor(() =>
      expect(officialBlueprintService.save).toHaveBeenCalledWith(
        'course-1',
        expect.objectContaining({
          sections: [
            expect.objectContaining({
              hasStrictSlotTimers: true,
              allowSlotCarryOver: false,
              slots: [
                expect.objectContaining({ slotOrderInSection: 1, durationSeconds: 45 }),
              ],
            }),
          ],
        }),
      ),
    )

    // Wait for reload after first save before toggling strict timers OFF
    await waitFor(() =>
      expect(officialBlueprintService.getActive).toHaveBeenCalledTimes(2),
    )

    // Turn strict timers OFF -> clears allowSlotCarryOver=false & durationSeconds=null
    fireEvent.click(screen.getByLabelText(/Đồng hồ cứng theo từng Vị trí — Phần 1/i))
    expect(screen.queryByLabelText(/Chuyển giờ dư sang Vị trí tiếp theo/i)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /Lưu Khung đề thi thật/i }))
    await waitFor(() =>
      expect(officialBlueprintService.save).toHaveBeenLastCalledWith(
        'course-1',
        expect.objectContaining({
          sections: [
            expect.objectContaining({
              hasStrictSlotTimers: false,
              allowSlotCarryOver: false,
              slots: [
                expect.objectContaining({ slotOrderInSection: 1, durationSeconds: null }),
              ],
            }),
          ],
        }),
      ),
    )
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

    render(<OfficialBlueprintEditorPanel courseId="course-1" courseCode="PEN401" />)
    expect(await screen.findByText(/Tổng trọng số: 10\.00 \/ 10\.00 đ/)).toBeInTheDocument()

    // TEXT_WRITING locks TEXT_RUBRIC & hides voice/follow-up controls (only 2 slots have Chế độ trả lời, not 3)
    expect(screen.getAllByLabelText('Chế độ trả lời')).toHaveLength(2)
    expect(screen.getByText(/Cách chấm khóa: Chấm bài viết trực tiếp \+ Rubric/i)).toBeInTheDocument()

    // STIMULUS_MULTI_ORAL: toggle Audio R2 & Notepad
    fireEvent.click(screen.getByLabelText(/Kèm tệp âm thanh ngữ liệu/i))
    expect(
      screen.getByText(/Bật Audio yêu cầu câu chọn từ Ngân hàng phải có file nghe R2/i),
    ).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText(/Số lượt nghe tối đa/i), { target: { value: '2' } })
    fireEvent.click(screen.getByLabelText(/Bật bảng nháp/i))

    // STIMULUS_MULTI_ORAL blocks minSubItems = 0
    const minSubInputs = screen.getAllByLabelText('Tối thiểu')
    fireEvent.change(minSubInputs[0], { target: { value: '0' } })
    fireEvent.click(screen.getByRole('button', { name: /Lưu Khung đề thi thật/i }))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      /bắt buộc hành lang câu hỏi con từ 1 đến 20/i,
    )
    expect(officialBlueprintService.save).not.toHaveBeenCalled()

    // Restore valid minSubItems = 3
    fireEvent.change(minSubInputs[0], { target: { value: '3' } })

    // ORAL_REPRODUCTION (Phần 3) must pick a prior section (DAG: only Câu 1 and Câu 2).
    const sourceSelect = screen.getByLabelText(
      /Vị trí nguồn đối chiếu/i,
    ) as HTMLSelectElement
    const optionTexts = Array.from(sourceSelect.options).map((o) => o.textContent ?? '')
    expect(optionTexts).toHaveLength(3) // placeholder + Slot 1 + Slot 2
    expect(optionTexts.some((t) => t.includes('Câu 1'))).toBe(true)
    expect(optionTexts.some((t) => t.includes('Câu 2'))).toBe(true)
    expect(optionTexts.some((t) => t.includes('Câu 3'))).toBe(false)

    // Saving without selecting source slot is blocked
    fireEvent.click(screen.getByRole('button', { name: /Lưu Khung đề thi thật/i }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/bắt buộc chọn Vị trí nguồn/i)
    expect(officialBlueprintService.save).not.toHaveBeenCalled()

    // Select Phần 2 (TEXT_WRITING) as context source -> save succeeds with contextSourceGlobalOrderIndex: 2.
    fireEvent.change(sourceSelect, { target: { value: 'slot-2' } })
    fireEvent.click(screen.getByRole('button', { name: /Lưu Khung đề thi thật/i }))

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
    await waitFor(() =>
      expect(officialBlueprintService.getActive).toHaveBeenCalledTimes(2),
    )
    const qtSelects = screen.getAllByLabelText('Loại câu hỏi *') as HTMLSelectElement[]
    fireEvent.change(qtSelects[2], { target: { value: 'qt-oral' } })
    expect(screen.queryByLabelText(/Vị trí nguồn đối chiếu/i)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /Lưu Khung đề thi thật/i }))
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
    fireEvent.click(screen.getByRole('button', { name: 'Đang hiện: Điểm (10đ)' }))
    expect(screen.getByText('Tổng tỷ trọng: 100.0% / 100.0%')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Thêm Phần thi mới' }))
    expect(screen.getByText(/4\/20 câu/)).toBeInTheDocument()
  })

  it('ExamPreparationDetailPage read-only blueprint modal renders v4.1 section timers and slot chips cleanly', async () => {
    const v4Blueprint = makeBlueprint({
      totalQuestions: 3,
      sections: [
        {
          id: 'sec-1',
          orderIndex: 1,
          title: 'Đọc Nghe & Viết',
          description: null,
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
      name: /Khung đề v1: Khung đề đa kỹ năng PEN401/,
    })
    expect(
      within(dialog).getByText('Đồng hồ cứng vị trí · Chuyển giờ dư trong Phần'),
    ).toBeInTheDocument()
    expect(within(dialog).getByText('Ngữ liệu · Đa câu')).toBeInTheDocument()
    expect(within(dialog).getByText('Giờ cứng 300s')).toBeInTheDocument()
    expect(within(dialog).getByText('Chuẩn bị 60s')).toBeInTheDocument()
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

    render(<OfficialBlueprintEditorPanel courseId="course-1" courseCode="PEN401" />)
    expect(await screen.findByText(/Tổng trọng số: 10\.00 \/ 10\.00 đ/)).toBeInTheDocument()

    // Slot 1 initially has prepSeconds = 45
    const prepInput = screen.getByLabelText(/Thời gian chuẩn bị/i) as HTMLInputElement
    expect(prepInput.value).toBe('45')

    // Switch Slot 1 from STIMULUS_MULTI_ORAL to ORAL_STANDARD -> prepSeconds resets to '' and field hides
    const qtSelects = screen.getAllByLabelText('Loại câu hỏi *') as HTMLSelectElement[]
    fireEvent.change(qtSelects[0], { target: { value: 'qt-oral' } })
    expect(screen.queryByLabelText(/Thời gian chuẩn bị/i)).toBeNull()

    // Toggle to percent mode and type decimal percentages 12.5% and 0.5% (preserving trailing dot during typing)
    fireEvent.click(screen.getByRole('button', { name: 'Đang hiện: Điểm (10đ)' }))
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
    expect(screen.getByText('Tổng tỷ trọng: 100.0% / 100.0%')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /Lưu Khung đề thi thật/i }))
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
    const confirmDialog = await screen.findByRole('alertdialog', { name: 'Xác nhận xóa loại câu hỏi' })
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

    fireEvent.change(within(editDialog).getByLabelText(/Kiểu bài học thuật chuẩn/i), {
      target: { value: 'TEXT_WRITING' },
    })
    fireEvent.click(within(editDialog).getByRole('button', { name: 'Lưu thay đổi' }))

    await waitFor(() => {
      const alerts = within(editDialog).getAllByRole('alert')
      expect(alerts).toHaveLength(1)
      expect(alerts[0]).toHaveTextContent(
        'Không thể đổi kiểu bài học thuật vì loại câu hỏi này đang được câu hỏi hoặc khung đề tham chiếu.',
      )
    })
  })
})
