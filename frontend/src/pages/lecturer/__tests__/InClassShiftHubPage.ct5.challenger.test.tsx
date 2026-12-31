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

const statsWithLeakedPart4: InClassShiftPoolStats = {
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
    {
      questionTypeId: 'qt-part4-leak',
      code: 'ROLEPLAY',
      name: 'Part 4: Leaked Roleplay',
      archetypeCode: 'AI_ROLEPLAY',
      counts: { easy: 2, medium: 2, hard: 2, total: 6 },
    },
  ],
}

describe('InClassShiftHubPage CT-5 Gate 2 Challenger probes', () => {
  beforeEach(() => {
    vi.mocked(inClassShiftService.getLecturerClasses).mockResolvedValue(englishClasses)
    vi.mocked(inClassShiftService.getPoolStats).mockResolvedValue(statsWithLeakedPart4)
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

  it('filters leaked Part 4 archetypes out of QUESTION_TYPES allocator UI', async () => {
    vi.mocked(inClassShiftService.listShifts).mockResolvedValue([])

    render(
      <MemoryRouter>
        <InClassShiftHubPage />
      </MemoryRouter>,
    )

    fireEvent.click(await screen.findByRole('button', { name: /Tạo ca kiểm tra/i }))
    fireEvent.change(await screen.findByPlaceholderText(/Kiểm tra tiến độ 1/i), {
      target: { value: 'English Filter Check' },
    })
    fireEvent.click(screen.getByRole('button', { name: /Tiếp tục/i }))

    expect(await screen.findByRole('option', { name: /Part 1: Reading & Cloze/ })).toBeInTheDocument()
    expect(screen.getByRole('option', { name: /Part 3: Writing/ })).toBeInTheDocument()
    expect(screen.queryByRole('option', { name: /Part 4: Leaked Roleplay/ })).toBeNull()
  })

  it('preserves ALL_COURSE_BANK mode when editing an existing English shift instead of forcing QUESTION_TYPES', async () => {
    const futureStart = new Date(Date.now() + 60 * 60_000).toISOString()
    const futureEnd = new Date(Date.now() + 3 * 60 * 60_000).toISOString()
    const legacyShift: InClassShift = {
      id: 'shift-ent-legacy-bank',
      classId: 'cls-ent',
      className: 'ENT104 - SE1801',
      courseCode: 'ENT104',
      title: 'Ca ngân hàng môn cũ',
      description: '',
      status: 'SCHEDULED',
      isLocked: false,
      startTime: futureStart,
      endTime: futureEnd,
      durationMinutes: 120,
      examDurationMinutes: 20,
      questionCount: 2,
      hasFollowUp: false,
      maxFollowUpQuestions: 0,
      isAutoPublishGrades: false,
      questionPoolMode: 'ALL_COURSE_BANK',
      selectedDifficulties: ['easy', 'medium'],
      selectedCloIds: [],
      passwordRotationSeconds: 300,
      gracePeriodSeconds: 45,
      joinedCount: 0,
      submittedCount: 0,
      createdAt: new Date().toISOString(),
    }

    vi.mocked(inClassShiftService.listShifts).mockResolvedValue([legacyShift])

    render(
      <MemoryRouter>
        <InClassShiftHubPage />
      </MemoryRouter>,
    )

    expect(await screen.findByText('Ca ngân hàng môn cũ')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /^Sửa$/i }))
    await screen.findByDisplayValue('Ca ngân hàng môn cũ')
    fireEvent.click(screen.getByRole('button', { name: /Tiếp tục/i }))

    const allBankRadio = await screen.findByRole('radio', { name: /Toàn bộ ngân hàng môn/i })
    expect(allBankRadio).toBeChecked()
    expect(screen.getByRole('radio', { name: /Theo Loại câu hỏi/i })).not.toBeChecked()
  })

  it('clears selectedQuestionIds when clearing the optional basket in edit mode', async () => {
    const futureStart = new Date(Date.now() + 60 * 60_000).toISOString()
    const futureEnd = new Date(Date.now() + 3 * 60 * 60_000).toISOString()
    const existingShift: InClassShift = {
      id: 'shift-ent-clear-basket',
      classId: 'cls-ent',
      className: 'ENT104 - SE1801',
      courseCode: 'ENT104',
      title: 'Ca có giỏ câu hỏi',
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

    vi.mocked(inClassShiftService.listShifts).mockResolvedValue([existingShift])
    vi.mocked(inClassShiftService.updateShift).mockResolvedValue(undefined)

    render(
      <MemoryRouter>
        <InClassShiftHubPage />
      </MemoryRouter>,
    )

    expect(await screen.findByText('Ca có giỏ câu hỏi')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /^Sửa$/i }))
    await screen.findByDisplayValue('Ca có giỏ câu hỏi')
    fireEvent.click(screen.getByRole('button', { name: /Tiếp tục/i }))

    expect(await screen.findByText(/Giỏ câu hỏi tùy chọn \(2 câu\)/i)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Chọn câu hỏi tùy chọn/i }))
    const dialog = await screen.findByRole('dialog', { name: /Chọn giỏ câu hỏi tùy chọn/i })
    fireEvent.click(within(dialog).getByRole('button', { name: /Bỏ chọn tất cả/i }))
    fireEvent.click(within(dialog).getByRole('button', { name: /Xác nhận giỏ câu/i }))

    expect(screen.getByText(/Giỏ câu hỏi tùy chọn \(0 câu\)/i)).toBeInTheDocument()

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Lưu thay đổi/i })).toBeEnabled()
    })
    fireEvent.click(screen.getByRole('button', { name: /Lưu thay đổi/i }))

    await waitFor(() => {
      expect(inClassShiftService.updateShift).toHaveBeenCalledWith(
        'shift-ent-clear-basket',
        expect.not.objectContaining({
          selectedQuestionIds: expect.anything(),
        }),
      )
    })
  })
})
