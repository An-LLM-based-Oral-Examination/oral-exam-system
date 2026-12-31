import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { InClassShiftHubPage } from '../InClassShiftHubPage'
import { inClassShiftService } from '@/services/inClassShift.service'
import type {
  InClassShift,
  InClassShiftPoolStats,
  LecturerClassOption,
} from '@/types/inClassShift.types'

vi.mock('@/services/inClassShift.service', () => ({
  inClassShiftService: {
    getLecturerClasses: vi.fn(),
    listShifts: vi.fn(),
    getPoolStats: vi.fn(),
    listApprovedPracticeQuestionsByType: vi.fn(),
    createShift: vi.fn(),
    updateShift: vi.fn(),
    activateShift: vi.fn(),
    closeShift: vi.fn(),
    getActivePassword: vi.fn(),
  },
}))

const englishClasses: LecturerClassOption[] = [
  {
    id: 'cls-ent',
    name: 'ENT104 - SE1801',
    courseId: 'course-ent',
    courseCode: 'ENT104',
    courseName: 'English for IT 1',
    studentCount: 25,
  },
]

const englishPoolStats: InClassShiftPoolStats = {
  classId: 'cls-ent',
  courseId: 'course-ent',
  courseCode: 'ENT104',
  isEnglishCourse: true,
  courseBankCounts: { easy: 3, medium: 3, hard: 1, total: 7 },
  clos: [],
  questionTypes: [
    {
      questionTypeId: 'qt-cloze',
      code: 'READ_ALOUD_CLOZE',
      name: 'Part 1: Reading & Cloze',
      archetypeCode: 'ORAL_CLOZE_READ_ALOUD',
      counts: { easy: 2, medium: 1, hard: 0, total: 3 },
    },
    {
      questionTypeId: 'qt-writing',
      code: 'ENGLISH_WRITING',
      name: 'Part 3: Writing',
      archetypeCode: 'TEXT_WRITING',
      counts: { easy: 1, medium: 2, hard: 1, total: 4 },
    },
  ],
}

describe('InClassShiftHubPage CT-5 QUESTION_TYPES & Question Basket', () => {
  beforeEach(() => {
    vi.mocked(inClassShiftService.getLecturerClasses).mockResolvedValue(englishClasses)
    vi.mocked(inClassShiftService.listShifts).mockResolvedValue([])
    vi.mocked(inClassShiftService.getPoolStats).mockResolvedValue(englishPoolStats)
    vi.mocked(inClassShiftService.listApprovedPracticeQuestionsByType).mockImplementation(
      async (_courseId, typeId) => {
        if (typeId === 'qt-cloze') {
          return [
            {
              id: 'q-cloze-1',
              title: 'Cloze Passage Unit 1',
              difficulty: 'easy',
              questionTypeId: 'qt-cloze',
              archetypeCode: 'ORAL_CLOZE_READ_ALOUD',
              itemCount: 5,
            },
          ]
        }
        return [
          {
            id: 'q-writing-1',
            title: 'Writing Essay Unit 2',
            difficulty: 'medium',
            questionTypeId: 'qt-writing',
            archetypeCode: 'TEXT_WRITING',
          },
        ]
      },
    )
  })

  afterEach(() => {
    cleanup()
    vi.resetAllMocks()
  })

  it('creates an English QUESTION_TYPES shift with typeAllocations, optional basket, and auto-disables incompatible follow-ups', async () => {
    vi.mocked(inClassShiftService.createShift).mockImplementation(async (req) => ({
      id: 'shift-ent-new',
      classId: req.classId,
      className: 'ENT104 - SE1801',
      courseCode: 'ENT104',
      title: req.shiftName,
      description: req.description ?? '',
      status: 'SCHEDULED',
      isLocked: false,
      startTime: req.startTime,
      endTime: req.endTime,
      durationMinutes: 120,
      examDurationMinutes: req.examDurationMinutes,
      questionCount: req.totalQuestionsPerStudent,
      hasFollowUp: req.hasFollowUp,
      maxFollowUpQuestions: req.maxFollowUpQuestions,
      isAutoPublishGrades: req.isAutoPublishGrades,
      questionPoolMode: req.questionPoolMode,
      selectedDifficulties: req.selectedDifficulties,
      selectedCloIds: [],
      typeAllocations: [
        {
          questionTypeId: 'qt-cloze',
          questionTypeName: 'Part 1: Reading & Cloze',
          archetypeCode: 'ORAL_CLOZE_READ_ALOUD',
          questionCount: 1,
        },
        {
          questionTypeId: 'qt-writing',
          questionTypeName: 'Part 3: Writing',
          archetypeCode: 'TEXT_WRITING',
          questionCount: 1,
        },
      ],
      selectedQuestionIds: req.selectedQuestionIds,
      passwordRotationSeconds: 300,
      gracePeriodSeconds: 45,
      joinedCount: 0,
      submittedCount: 0,
      createdAt: new Date().toISOString(),
    }))

    render(
      <MemoryRouter>
        <InClassShiftHubPage />
      </MemoryRouter>,
    )

    fireEvent.click(await screen.findByRole('button', { name: /Tạo ca kiểm tra/i }))
    fireEvent.change(await screen.findByPlaceholderText(/Kiểm tra tiến độ 1/i), {
      target: { value: 'English Mid-Term Check' },
    })
    fireEvent.click(screen.getByRole('button', { name: /Tiếp tục/i }))

    expect(await screen.findByLabelText('Loại bài 1 phần 1')).toHaveValue('qt-cloze')
    fireEvent.change(screen.getByLabelText('Số phút phần 1'), { target: { value: '15' } })
    fireEvent.click(screen.getByRole('button', { name: /Thêm phần/i }))
    fireEvent.change(screen.getByLabelText('Loại bài 1 phần 2'), { target: { value: 'qt-writing' } })

    // Câu hỏi phụ tự động tắt & vô hiệu hóa vì Part 1 / Part 3 không hỗ trợ
    const followUpSwitch = screen.getByRole('switch', { name: 'Câu hỏi phụ' })
    expect(followUpSwitch).toBeDisabled()
    expect(followUpSwitch).toHaveAttribute('aria-checked', 'false')

    // Mở giỏ câu hỏi tùy chọn
    fireEvent.click(screen.getByRole('button', { name: /Chọn câu hỏi tùy chọn/i }))
    const basketDialog = await screen.findByRole('dialog', {
      name: /Chọn giỏ câu hỏi tùy chọn/i,
    })
    fireEvent.click(await within(basketDialog).findByRole('checkbox', { name: /Cloze Passage Unit 1/i }))
    fireEvent.click(within(basketDialog).getByRole('checkbox', { name: /Writing Essay Unit 2/i }))
    fireEvent.click(within(basketDialog).getByRole('button', { name: 'Xác nhận giỏ câu' }))

    expect(screen.getByText(/Giỏ câu hỏi tùy chọn \(2 câu\)/i)).toBeInTheDocument()

    const submitBtn = screen.getByRole('button', { name: /^Tạo ca$/i })
    expect(submitBtn).toBeEnabled()
    fireEvent.click(submitBtn)

    await waitFor(() => {
      expect(inClassShiftService.createShift).toHaveBeenCalledTimes(1)
    })

    const sentPayload = vi.mocked(inClassShiftService.createShift).mock.calls[0][0]
    expect(sentPayload.questionPoolMode).toBe('QUESTION_TYPES')
    expect(sentPayload.typeAllocations).toEqual([
      { questionTypeId: 'qt-cloze', questionCount: 1 },
      { questionTypeId: 'qt-writing', questionCount: 1 },
    ])
    expect(sentPayload.blueprint).toEqual([
      { title: 'Phần 1', minutes: 15, questionTypeIds: ['qt-cloze'] },
      { title: 'Phần 2', minutes: 5, questionTypeIds: ['qt-writing'] },
    ])
    expect(sentPayload.selectedQuestionIds).toEqual(['q-cloze-1', 'q-writing-1'])
    expect(sentPayload.hasFollowUp).toBe(false)
    expect(sentPayload.maxFollowUpQuestions).toBe(0)
  })

  it('hydrates existing typeAllocations and selectedQuestionIds when editing a SCHEDULED QUESTION_TYPES shift', async () => {
    const futureStart = new Date(Date.now() + 60 * 60_000).toISOString()
    const futureEnd = new Date(Date.now() + 3 * 60 * 60_000).toISOString()
    const existingEnglishShift: InClassShift = {
      id: 'shift-ent-edit',
      classId: 'cls-ent',
      className: 'ENT104 - SE1801',
      courseCode: 'ENT104',
      title: 'Ca Tiếng Anh Đã Lên Lịch',
      description: '',
      status: 'SCHEDULED',
      isLocked: false,
      startTime: futureStart,
      endTime: futureEnd,
      durationMinutes: 120,
      examDurationMinutes: 25,
      questionCount: 2,
      hasFollowUp: false,
      maxFollowUpQuestions: 0,
      isAutoPublishGrades: false,
      questionPoolMode: 'QUESTION_TYPES',
      selectedDifficulties: ['easy', 'medium'],
      selectedCloIds: [],
      typeAllocations: [
        {
          questionTypeId: 'qt-cloze',
          questionTypeName: 'Part 1: Reading & Cloze',
          archetypeCode: 'ORAL_CLOZE_READ_ALOUD',
          questionCount: 1,
        },
        {
          questionTypeId: 'qt-writing',
          questionTypeName: 'Part 3: Writing',
          archetypeCode: 'TEXT_WRITING',
          questionCount: 1,
        },
      ],
      selectedQuestionIds: ['q-cloze-1', 'q-writing-1'],
      passwordRotationSeconds: 300,
      gracePeriodSeconds: 45,
      joinedCount: 0,
      submittedCount: 0,
      createdAt: new Date().toISOString(),
    }

    vi.mocked(inClassShiftService.listShifts).mockResolvedValue([existingEnglishShift])
    vi.mocked(inClassShiftService.updateShift).mockResolvedValue(undefined)

    render(
      <MemoryRouter>
        <InClassShiftHubPage />
      </MemoryRouter>,
    )

    expect(await screen.findByText('Ca Tiếng Anh Đã Lên Lịch')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /^Sửa$/i }))
    await screen.findByDisplayValue('Ca Tiếng Anh Đã Lên Lịch')
    fireEvent.click(screen.getByRole('button', { name: /Tiếp tục/i }))

    expect(await screen.findByLabelText('Số câu Part 1: Reading & Cloze')).toHaveValue(1)
    expect(screen.getByLabelText('Số câu Part 3: Writing')).toHaveValue(1)
    expect(screen.getByText(/Giỏ câu hỏi tùy chọn \(2 câu\)/i)).toBeInTheDocument()

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Lưu thay đổi/i })).toBeEnabled()
    })
    fireEvent.click(screen.getByRole('button', { name: /Lưu thay đổi/i }))

    await waitFor(() => {
      expect(inClassShiftService.updateShift).toHaveBeenCalledWith(
        'shift-ent-edit',
        expect.objectContaining({
          questionPoolMode: 'QUESTION_TYPES',
          typeAllocations: [
            { questionTypeId: 'qt-cloze', questionCount: 1 },
            { questionTypeId: 'qt-writing', questionCount: 1 },
          ],
          selectedQuestionIds: ['q-cloze-1', 'q-writing-1'],
        }),
      )
    })
  })
})
