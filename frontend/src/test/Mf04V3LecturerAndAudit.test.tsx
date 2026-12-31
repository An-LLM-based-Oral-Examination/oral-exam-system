import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { dismissToast, getToasts } from '@/components/common/toastStore'
import { AuditEvidencePage } from '@/pages/lecturer/AuditEvidencePage'
import { ExamAuthoringPage } from '@/pages/lecturer/ExamAuthoringPage'
import { ExamAuthoringDetailPage } from '@/pages/lecturer/ExamAuthoringDetailPage'
import {
  canFitBankSelection,
  emptyQuestion,
  formatSectionHeading,
  initialSlots,
  paperReady,
  placementPlan,
  questionErrors,
  resolveBlueprintActiveClos,
  type PaperQuestionDraft,
} from '@/lib/examPaperAuthoring'
import { useAuth } from '@/hooks/useAuth'
import { useExamPreparationDetail } from '@/hooks/useExamPreparationDetail'
import { officialExamService } from '@/services/officialExam.service'
import { examPreparationService } from '@/services/examPreparation.service'
import { examSetBankService } from '@/services/examSetBank.service'
import { officialBlueprintService } from '@/services/officialBlueprint.service'
import { courseQuestionTypeService } from '@/services/courseQuestionType.service'
import { courseCloService } from '@/services/courseClo.service'
import { courseService } from '@/services/course.service'
import { classService } from '@/services/class.service'
import type { AuthContextType } from '@/context/auth-context'
import type { CourseClo } from '@/types/courseClo.types'
import type {
  ExamAuthoringAssignment,
  ExamBlueprint,
  ExamPaper,
  ExamPreparation,
  PaperQuestion,
} from '@/types/examPreparation.types'
import type {
  CourseQuestionTypeDto,
  ExamSetBankItemDto,
  OfficialBlueprintDto,
} from '@/types/mf04V3.types'
import type { AuditEvidenceItem, OfficialExamSession } from '@/types/officialExam.types'

vi.mock('@/hooks/useAuth', () => ({
  useAuth: vi.fn(),
}))

vi.mock('@/hooks/useExamPreparationDetail', () => ({
  useExamPreparationDetail: vi.fn(),
}))

vi.mock('@/services/officialExam.service', () => ({
  officialExamService: {
    getShifts: vi.fn(),
    getAuditEvidence: vi.fn(),
    overrideScore: vi.fn(),
    lockTicket: vi.fn(),
    confirmTicketAudit: vi.fn(),
    exportShiftExcel: vi.fn(),
    exportShiftPdf: vi.fn(),
  },
}))

vi.mock('@/services/examPreparation.service', () => ({
  examPreparationService: {
    list: vi.fn(),
    paperById: vi.fn(),
    createPaper: vi.fn(),
    submitSinglePaper: vi.fn(),
    archiveDraftPaper: vi.fn(),
    availableQuestions: vi.fn(),
    savePaper: vi.fn(),
    createQuestion: vi.fn(),
    submitAssignment: vi.fn(),
  },
}))

vi.mock('@/services/examSetBank.service', () => ({
  examSetBankService: {
    list: vi.fn(),
    listAuthoringAssignments: vi.fn(),
  },
}))

vi.mock('@/services/officialBlueprint.service', () => ({
  officialBlueprintService: {
    getActive: vi.fn(),
    getVersion: vi.fn(),
  },
}))

vi.mock('@/services/courseQuestionType.service', () => ({
  courseQuestionTypeService: {
    list: vi.fn(),
  },
}))

vi.mock('@/services/courseClo.service', () => ({
  courseCloService: {
    list: vi.fn(),
  },
}))

vi.mock('@/services/course.service', () => ({
  courseService: {
    getLecturerCourses: vi.fn(),
  },
}))

vi.mock('@/services/class.service', () => ({
  classService: {
    listSemesters: vi.fn(),
  },
}))

const SAMPLE_MODEL_ANSWER =
  'Trình bày rõ khái niệm cốt lõi, phân tích đánh đổi kiến trúc và đưa ví dụ thực tế cụ thể trong hệ thống.'

function buildInstructorAuth(id = 'lec-me', fullName = 'Giảng viên Kiểm thử'): AuthContextType {
  return {
    user: {
      id,
      email: `${id}@fpt.edu.vn`,
      fullName,
      role: 'Instructor',
    },
    token: 'test-token',
    isAuthenticated: true,
    isLoading: false,
    authError: null,
    isStudent: false,
    isInstructor: true,
    isDepartmentHead: false,
    isExaminationOfficer: false,
    isProctor: false,
    isAdmin: false,
    loginWithPassword: vi.fn(async () => {}),
    loginWithGoogle: vi.fn(async () => {}),
    changePassword: vi.fn(async () => {}),
    logout: vi.fn(async () => {}),
    hasRole: vi.fn(() => true),
  }
}

function buildClo(
  id: string,
  cloCode: string,
  orderIndex: number,
  isActive = true,
): CourseClo {
  return {
    id,
    courseId: 'course-1',
    cloCode,
    description: `Mô tả ${cloCode}`,
    bloomLevel: 'Apply',
    orderIndex,
    isActive,
    createdAt: '2026-10-01T00:00:00Z',
  }
}

function buildQuestionType(
  id: string,
  code: string | null,
  name: string,
  displayOrder: number,
): CourseQuestionTypeDto {
  return {
    id,
    courseId: 'course-1',
    code,
    name,
    description: null,
    displayOrder,
    isActive: true,
    usageCount: 0,
    createdBy: 'tbm-1',
    createdAt: '2026-10-01T00:00:00Z',
    updatedAt: '2026-10-01T00:00:00Z',
  }
}

function buildValidDraft(overrides: Partial<PaperQuestionDraft> = {}): PaperQuestionDraft {
  return {
    ...emptyQuestion('clo-1'),
    origin: 'bank',
    title: 'Câu hỏi kiểm thử hợp lệ',
    content: 'Phân tích kiến trúc phân tầng và kiểm soát đồng thời trong ứng dụng web.',
    sampleAnswer: SAMPLE_MODEL_ANSWER,
    questionTypeId: 'qt-theory',
    bloomLevel: 'Apply',
    rubric: {
      name: 'Rubric chuẩn 10đ',
      description: '',
      totalMaxScore: 10,
      criteria: [
        {
          criterionName: 'Khái niệm nền tảng',
          description: '',
          maxScore: 5,
          weight: 0.5,
          bloomLevel: 'Apply',
          orderIndex: 1,
        },
        {
          criterionName: 'Phân tích tình huống',
          description: '',
          maxScore: 5,
          weight: 0.5,
          bloomLevel: 'Analyze',
          orderIndex: 2,
        },
      ],
    },
    ...overrides,
  }
}

function buildSavedPaperQuestion(overrides: Partial<PaperQuestion> = {}): PaperQuestion {
  return {
    source: 'manual',
    isBankQuestion: false,
    questionId: 'q-1',
    sourceQuestionId: null,
    structureSlotId: 'slot-s1',
    sectionId: 'sec-1',
    sectionOrderIndex: 1,
    sectionTitle: 'Phần 1',
    slotOrderInSection: 1,
    questionTypeId: 'qt-theory',
    questionTypeName: 'Lý thuyết cốt lõi',
    maxPoints: 5,
    orderIndex: 1,
    title: 'Câu hỏi đã lưu',
    content: 'Nội dung câu hỏi đầy đủ',
    bloomLevel: 'Apply',
    difficulty: 'medium',
    cloId: 'clo-1',
    sampleAnswer: SAMPLE_MODEL_ANSWER,
    imageUrl: null,
    imageDescription: null,
    rubricName: 'Rubric chuẩn',
    totalMaxScore: 10,
    criteria: [
      {
        name: 'Ý chính 1',
        description: null,
        maxScore: 5,
        weight: 0.5,
        bloomLevel: 'Apply',
        orderIndex: 1,
      },
      {
        name: 'Ý chính 2',
        description: null,
        maxScore: 5,
        weight: 0.5,
        bloomLevel: 'Apply',
        orderIndex: 2,
      },
    ],
    ...overrides,
  }
}

function buildPaper(overrides: Partial<ExamPaper> = {}): ExamPaper {
  return {
    id: 'paper-1',
    assignmentId: 'assign-1',
    structureId: 'bp-v3',
    structureVersion: 3,
    courseId: 'course-1',
    courseCode: 'SWP391',
    sessionId: 'session-1',
    createdBy: 'lec-me',
    setCode: 'SWP391-01',
    status: 'DRAFT',
    reviewNotes: null,
    submittedAt: null,
    approvedAt: null,
    handedOverAt: null,
    generatedAt: '2026-11-01T00:00:00Z',
    isSampleSet: false,
    isActive: true,
    questions: [],
    ...overrides,
  }
}

function buildBankItem(overrides: Partial<ExamSetBankItemDto> = {}): ExamSetBankItemDto {
  return {
    id: 'bank-item-1',
    courseId: 'course-1',
    structureId: 'bp-v3',
    structureVersion: 3,
    assignmentId: null,
    setCode: 'PRO-01',
    status: 'DRAFT',
    isSampleSet: false,
    isActive: true,
    createdBy: 'lec-me',
    createdByName: 'Giảng viên Kiểm thử',
    approvedBy: null,
    approvedAt: null,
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

function buildOfficialBlueprintV3(overrides: Partial<OfficialBlueprintDto> = {}): OfficialBlueprintDto {
  return {
    id: 'bp-v3',
    courseId: 'course-1',
    courseCode: 'SWP391',
    name: 'Khung đề thi thật v3',
    structureKind: 'OFFICIAL',
    version: 3,
    parentStructureId: null,
    totalQuestions: 2,
    easyCount: 0,
    mediumCount: 2,
    hardCount: 0,
    durationMinutes: 15,
    requiredSetCount: 2,
    isActive: true,
    isReferenced: false,
    createdBy: 'tbm-1',
    createdAt: '2026-11-01T00:00:00Z',
    sections: [
      {
        id: 'sec-1',
        orderIndex: 1,
        title: 'Lý thuyết cốt lõi',
        description: null,
        durationMinutes: 7,
        slots: [
          {
            id: 'slot-s1',
            sectionId: 'sec-1',
            slotOrderInSection: 1,
            globalOrderIndex: 1,
            questionTypeId: 'qt-theory',
            questionTypeName: 'Lý thuyết cốt lõi',
            cloId: 'clo-1',
            cloCode: 'CLO1',
            difficulty: 'medium',
            bloomLevel: 'Apply',
            maxPoints: 4,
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
        title: 'Thiết kế hệ thống',
        description: null,
        durationMinutes: 8,
        slots: [
          {
            id: 'slot-s2',
            sectionId: 'sec-2',
            slotOrderInSection: 1,
            globalOrderIndex: 2,
            questionTypeId: 'qt-design',
            questionTypeName: 'Thiết kế hệ thống',
            cloId: null,
            cloCode: null,
            difficulty: 'medium',
            bloomLevel: 'Analyze',
            maxPoints: 6,
            inputMode: 'VoiceOnly',
            transcriptBufferSeconds: null,
            hasFollowUp: false,
            maxFollowUpQuestions: 0,
          },
        ],
      },
    ],
    ...overrides,
  }
}

afterEach(() => {
  for (const { id } of getToasts()) dismissToast(id)
})

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(useAuth).mockReturnValue(buildInstructorAuth())
  vi.mocked(officialExamService.getShifts).mockResolvedValue([])
  vi.mocked(examPreparationService.availableQuestions).mockResolvedValue([])
  vi.mocked(examSetBankService.listAuthoringAssignments).mockResolvedValue([])
})

describe('MF-04 Redesign v3 — Wave 3: Giảng viên & Hậu kiểm đa câu', () => {
  it('1. AuditEvidencePage renders multi-question mainSubmissions[], separates ticket total (6.8) from per-question 0-10 ScoreOverrideForm, forwards active submissionId, and resets after save/reload', async () => {
    const initialTicket: AuditEvidenceItem = {
      ticketId: 'ticket-v3-1',
      studentCode: 'SE180999',
      fullName: 'Trần Minh Quân',
      seatNumber: 3,
      status: 'AI_GRADED',
      isLocked: false,
      // Live BE puts ticket weighted total on top-level aiScore/finalScore and last submission metadata on flat fields
      aiScore: 6.8,
      finalScore: 6.8,
      ticketTotalAiScore: 6.8,
      ticketTotalFinalScore: 6.8,
      confidenceScore: 0.65,
      isSuspicious: true,
      suspiciousReason: 'Câu 1 có độ tin cậy AI dưới 0.70',
      submissionId: 'sub-q2',
      audioR2Url: null,
      audioHashSha256: null,
      transcriptWhisper: 'Transcript câu 2 chi tiết',
      cotTrace: 'Phân tích AI câu 2',
      sectionOrderIndex: 2,
      sectionTitle: 'Thiết kế hệ thống',
      questionTypeName: 'Tình huống thực tế',
      maxPoints: 6.0,
      weightedAiScore: 3.6,
      weightedFinalScore: 3.6,
      mainSubmissions: [
        {
          submissionId: 'sub-q1',
          examQuestionId: 'eq-1',
          orderIndex: 1,
          questionTitle: 'Khái niệm Clean Architecture',
          questionContent: 'Giải thích Dependency Rule trong Clean Architecture.',
          questionImageUrl: null,
          questionImageDescription: null,
          audioR2Url: null,
          audioHashSha256: null,
          transcriptWhisper: 'Transcript câu 1 chi tiết',
          timestampsWhisper: null,
          aiScore: 8.0,
          confidenceScore: 0.65,
          isSuspicious: true,
          suspiciousReason: 'Câu 1 có độ tin cậy AI dưới 0.70',
          finalScore: 8.0,
          cotTrace: 'Phân tích AI câu 1',
          sectionId: 'sec-1',
          sectionOrderIndex: 1,
          sectionTitle: 'Lý thuyết nền tảng',
          questionTypeName: 'Lý thuyết cốt lõi',
          maxPoints: 4.0,
          weightedAiScore: 3.2,
          weightedFinalScore: 3.2,
        },
        {
          submissionId: 'sub-q2',
          examQuestionId: 'eq-2',
          orderIndex: 2,
          questionTitle: 'Thiết kế hàng đợi bất đồng bộ',
          questionContent: 'Đề xuất cơ chế Persist-First và retry khi chấm thi.',
          questionImageUrl: null,
          questionImageDescription: null,
          audioR2Url: null,
          audioHashSha256: null,
          transcriptWhisper: 'Transcript câu 2 chi tiết',
          timestampsWhisper: null,
          aiScore: 6.0,
          confidenceScore: 0.88,
          isSuspicious: false,
          suspiciousReason: null,
          finalScore: 6.0,
          cotTrace: 'Phân tích AI câu 2',
          sectionId: 'sec-2',
          sectionOrderIndex: 2,
          sectionTitle: 'Thiết kế hệ thống',
          questionTypeName: 'Tình huống thực tế',
          maxPoints: 6.0,
          weightedAiScore: 3.6,
          weightedFinalScore: 3.6,
        },
      ],
    }

    const reloadedTicket: AuditEvidenceItem = {
      ...initialTicket,
      status: 'AUDITED',
      finalScore: 8.6,
      ticketTotalFinalScore: 8.6,
      overrideReason: 'Thí sinh giải thích đầy đủ kiến trúc và trade-off cho câu 2.',
      auditedByName: 'Giảng viên Kiểm thử',
      mainSubmissions: [
        initialTicket.mainSubmissions![0],
        {
          ...initialTicket.mainSubmissions![1],
          finalScore: 9.0,
          weightedFinalScore: 5.4,
        },
      ],
    }

    vi.mocked(officialExamService.getAuditEvidence)
      .mockResolvedValueOnce([initialTicket])
      .mockResolvedValueOnce([reloadedTicket])
    vi.mocked(officialExamService.overrideScore).mockResolvedValue({
      auditId: 'audit-v3-2',
      ticketId: 'ticket-v3-1',
      lecturerId: 'lec-me',
      originalAiScore: 6.0,
      auditedScore: 9.0,
      overrideReason: 'Thí sinh giải thích đầy đủ kiến trúc và trade-off cho câu 2.',
      auditedAt: '2026-12-01T00:00:00Z',
      ticketStatus: 'AUDITED',
      isLocked: false,
    })

    render(
      <MemoryRouter initialEntries={['/lecturer/audit-evidence?shiftId=shift-v3']}>
        <Routes>
          <Route path="/lecturer/audit-evidence" element={<AuditEvidencePage />} />
        </Routes>
      </MemoryRouter>,
    )

    expect(await screen.findByText('Transcript câu 1 chi tiết')).toBeInTheDocument()
    expect(screen.getByText(/Tổng quy đổi vé: 6\.80 \/ 10\.00 đ/)).toBeInTheDocument()

    const q1Tab = screen.getByRole('tab', { name: /Câu 1/ })
    const q2Tab = screen.getByRole('tab', { name: /Câu 2/ })
    expect(q1Tab).toHaveAttribute('aria-selected', 'true')
    expect(q2Tab).toHaveAttribute('aria-selected', 'false')

    // ScoreOverrideForm must receive Câu 1's 0-10 score (8), NOT ticket total (6.8)
    const scoreInputQ1 = screen.getByRole('spinbutton') as HTMLInputElement
    expect(scoreInputQ1.value).toBe('8')
    expect(scoreInputQ1.value).not.toBe('6.8')
    expect(screen.getAllByText(/Quy đổi:\s*3\.20 \/ 4\.00 đ/).length).toBeGreaterThanOrEqual(1)

    // Out-of-range score (99) must NOT clamp to 10 in ScoreOverrideForm's weighted preview
    const overrideForm = scoreInputQ1.closest('form') as HTMLFormElement
    expect(within(overrideForm).getByText(/Quy đổi:\s*3\.20 \/ 4\.00 đ/)).toBeInTheDocument()
    fireEvent.change(scoreInputQ1, { target: { value: '99' } })
    expect(within(overrideForm).queryByText(/Quy đổi:/)).toBeNull()

    // Switch to Câu 2
    fireEvent.click(q2Tab)
    expect(q2Tab).toHaveAttribute('aria-selected', 'true')
    expect(await screen.findByText('Transcript câu 2 chi tiết')).toBeInTheDocument()
    expect(screen.getByText(/Tổng quy đổi vé: 6\.80 \/ 10\.00 đ/)).toBeInTheDocument()

    const scoreInputQ2 = screen.getByRole('spinbutton') as HTMLInputElement
    const reasonInputQ2 = screen.getByRole('textbox') as HTMLTextAreaElement
    expect(scoreInputQ2.value).toBe('6')
    expect(scoreInputQ2.value).not.toBe('6.8')
    expect(reasonInputQ2.value).toBe('')
    expect(screen.getAllByText(/Quy đổi:\s*3\.60 \/ 6\.00 đ/).length).toBeGreaterThanOrEqual(1)

    // Save override for Câu 2
    const reasonText = 'Thí sinh giải thích đầy đủ kiến trúc và trade-off cho câu 2.'
    fireEvent.change(scoreInputQ2, { target: { value: '9' } })
    fireEvent.change(reasonInputQ2, { target: { value: reasonText } })
    fireEvent.click(screen.getByRole('button', { name: /Lưu điểm hậu kiểm/i }))

    await waitFor(() =>
      expect(officialExamService.overrideScore).toHaveBeenCalledWith('ticket-v3-1', {
        submissionId: 'sub-q2',
        auditedScore: 9,
        overrideReason: reasonText,
      }),
    )

    // After reloadKey refresh, stay on Câu 2, update ticket total (8.60), sync new score (9) and clear reason
    expect(await screen.findByText(/Tổng quy đổi vé: 8\.60 \/ 10\.00 đ/)).toBeInTheDocument()
    await waitFor(() => {
      const refreshedScore = screen.getByRole('spinbutton') as HTMLInputElement
      const refreshedReason = screen.getByRole('textbox') as HTMLTextAreaElement
      expect(refreshedScore.value).toBe('9')
      expect(refreshedReason.value).toBe('')
    })
    expect(screen.getByRole('tab', { name: /Câu 2/ })).toHaveAttribute('aria-selected', 'true')
  })

  it('2. initialSlots 2-phase matching prevents an empty earlier slot from stealing Q2 saved at structureSlotId=slot-s2', () => {
    const clos = [buildClo('clo-1', 'CLO1', 1)]
    const legacyBlueprint: ExamBlueprint = {
      id: 'bp-same',
      name: 'Khung 2 slot cùng độ khó',
      totalQuestions: 2,
      durationMinutes: 15,
      easyCount: 0,
      mediumCount: 2,
      hardCount: 0,
      cloIds: ['clo-1'],
    }
    const officialBp = buildOfficialBlueprintV3({
      id: 'bp-same',
      sections: [
        {
          id: 'sec-1',
          orderIndex: 1,
          title: 'Phần chung',
          description: null,
          durationMinutes: 15,
          slots: [
            {
              id: 'slot-s1',
              sectionId: 'sec-1',
              slotOrderInSection: 1,
              globalOrderIndex: 1,
              questionTypeId: 'qt-theory',
              questionTypeName: 'Lý thuyết cốt lõi',
              cloId: 'clo-1',
              cloCode: 'CLO1',
              difficulty: 'medium',
              bloomLevel: 'Apply',
              maxPoints: 5,
              inputMode: 'VoiceOnly',
              transcriptBufferSeconds: null,
              hasFollowUp: false,
              maxFollowUpQuestions: 0,
            },
            {
              id: 'slot-s2',
              sectionId: 'sec-1',
              slotOrderInSection: 2,
              globalOrderIndex: 2,
              questionTypeId: 'qt-theory',
              questionTypeName: 'Lý thuyết cốt lõi',
              cloId: 'clo-1',
              cloCode: 'CLO1',
              difficulty: 'medium',
              bloomLevel: 'Apply',
              maxPoints: 5,
              inputMode: 'VoiceOnly',
              transcriptBufferSeconds: null,
              hasFollowUp: false,
              maxFollowUpQuestions: 0,
            },
          ],
        },
      ],
    })

    const savedOnlySlot2Paper = buildPaper({
      structureId: 'bp-same',
      questions: [
        buildSavedPaperQuestion({
          questionId: 'q-slot-2',
          structureSlotId: 'slot-s2',
          slotOrderInSection: 2,
          orderIndex: 2,
          title: 'Câu đã lưu chính xác ở Slot 2',
          difficulty: 'medium',
          questionTypeId: 'qt-theory',
          cloId: 'clo-1',
        }),
      ],
    })

    const mapped = initialSlots(legacyBlueprint, clos, savedOnlySlot2Paper, officialBp)
    expect(mapped).toHaveLength(2)
    expect(mapped[0].structureSlotId).toBe('slot-s1')
    expect(mapped[0].question.id).toBeUndefined()
    expect(mapped[0].question.title).toBe('')
    expect(mapped[1].structureSlotId).toBe('slot-s2')
    expect(mapped[1].question.id).toBe('q-slot-2')
    expect(mapped[1].question.title).toBe('Câu đã lưu chính xác ở Slot 2')

    // Phase 2 fallback still maps a legacy question (structureSlotId = null) onto remaining empty slot 1
    const mixedPaper = buildPaper({
      structureId: 'bp-same',
      questions: [
        buildSavedPaperQuestion({
          questionId: 'q-legacy',
          structureSlotId: null,
          orderIndex: 1,
          title: 'Câu legacy không có slotId',
        }),
        ...savedOnlySlot2Paper.questions,
      ],
    })
    const mappedMixed = initialSlots(legacyBlueprint, clos, mixedPaper, officialBp)
    expect(mappedMixed[0].question.id).toBe('q-legacy')
    expect(mappedMixed[1].question.id).toBe('q-slot-2')
  })

  it('3. Mixed CLO blueprint [CLO1, null, CLO2] validates pinned vs wildcard slots and places adversarial bank choices via bipartite matching', () => {
    const clos = [
      buildClo('clo-1', 'CLO1', 1, true),
      buildClo('clo-2', 'CLO2', 2, true),
      buildClo('clo-3', 'CLO3', 3, true),
      buildClo('clo-4', 'CLO4', 4, false),
    ]
    const mixedBlueprint = buildOfficialBlueprintV3({
      id: 'bp-mixed',
      totalQuestions: 3,
      mediumCount: 3,
      sections: [
        {
          id: 'sec-1',
          orderIndex: 1,
          title: 'Phần tổng hợp',
          description: null,
          durationMinutes: 15,
          slots: [
            {
              id: 's-clo1',
              sectionId: 'sec-1',
              slotOrderInSection: 1,
              globalOrderIndex: 1,
              questionTypeId: 'qt-theory',
              questionTypeName: 'Lý thuyết cốt lõi',
              cloId: 'clo-1',
              cloCode: 'CLO1',
              difficulty: 'medium',
              bloomLevel: 'Apply',
              maxPoints: 3,
              inputMode: 'VoiceOnly',
              transcriptBufferSeconds: null,
              hasFollowUp: false,
              maxFollowUpQuestions: 0,
            },
            {
              id: 's-open',
              sectionId: 'sec-1',
              slotOrderInSection: 2,
              globalOrderIndex: 2,
              questionTypeId: 'qt-theory',
              questionTypeName: 'Lý thuyết cốt lõi',
              cloId: null,
              cloCode: null,
              difficulty: 'medium',
              bloomLevel: null,
              maxPoints: 3,
              inputMode: 'VoiceOnly',
              transcriptBufferSeconds: null,
              hasFollowUp: false,
              maxFollowUpQuestions: 0,
            },
            {
              id: 's-clo2',
              sectionId: 'sec-1',
              slotOrderInSection: 3,
              globalOrderIndex: 3,
              questionTypeId: 'qt-theory',
              questionTypeName: 'Lý thuyết cốt lõi',
              cloId: 'clo-2',
              cloCode: 'CLO2',
              difficulty: 'medium',
              bloomLevel: 'Analyze',
              maxPoints: 4,
              inputMode: 'VoiceOnly',
              transcriptBufferSeconds: null,
              hasFollowUp: false,
              maxFollowUpQuestions: 0,
            },
          ],
        },
      ],
    })
    const legacyBp: ExamBlueprint = {
      id: 'bp-mixed',
      name: 'Khung hỗn hợp',
      totalQuestions: 3,
      durationMinutes: 15,
      easyCount: 0,
      mediumCount: 3,
      hardCount: 0,
      cloIds: [],
    }

    // Active CLOs must include all active course CLOs (CLO1, CLO2, CLO3) when any slot has cloId === null
    const resolvedClos = resolveBlueprintActiveClos(clos, legacyBp, mixedBlueprint)
    expect(resolvedClos.map((c) => c.id)).toEqual(['clo-1', 'clo-2', 'clo-3'])

    // Wildcard slot allows CLO3 (active) & any Bloom; pinned CLO1/Analyze slots reject mismatches
    const openSlotDraft = buildValidDraft({ cloId: 'clo-3', bloomLevel: 'Create' })
    expect(questionErrors(openSlotDraft, resolvedClos, null, null).cloId).toBeUndefined()
    expect(questionErrors(openSlotDraft, resolvedClos, null, null).bloomLevel).toBeUndefined()

    const wrongPinnedDraft = buildValidDraft({ cloId: 'clo-2', bloomLevel: 'Apply' })
    expect(questionErrors(wrongPinnedDraft, resolvedClos, 'clo-1', 'Apply').cloId).toContain('CLO1')
    expect(questionErrors(wrongPinnedDraft, resolvedClos, 'clo-2', 'Analyze').bloomLevel).toContain(
      'Analyze',
    )

    // paperReady enforces pinned slot targetCloId AND bloomLevel while permitting flexible wildcard slot
    const validPaper = buildPaper({
      structureId: 'bp-mixed',
      questions: [
        buildSavedPaperQuestion({
          questionId: 'q1',
          structureSlotId: 's-clo1',
          cloId: 'clo-1',
          bloomLevel: 'Apply',
          orderIndex: 1,
        }),
        buildSavedPaperQuestion({
          questionId: 'q2',
          structureSlotId: 's-open',
          cloId: 'clo-3',
          bloomLevel: 'Create',
          orderIndex: 2,
        }),
        buildSavedPaperQuestion({
          questionId: 'q3',
          structureSlotId: 's-clo2',
          cloId: 'clo-2',
          bloomLevel: 'Analyze',
          orderIndex: 3,
        }),
      ],
    })
    expect(paperReady(validPaper, legacyBp, clos, mixedBlueprint)).toBe(true)

    const mismatchedPinnedPaper = buildPaper({
      structureId: 'bp-mixed',
      questions: [
        buildSavedPaperQuestion({
          questionId: 'q1',
          structureSlotId: 's-clo1',
          cloId: 'clo-2',
          bloomLevel: 'Apply',
          orderIndex: 1,
        }),
        buildSavedPaperQuestion({
          questionId: 'q2',
          structureSlotId: 's-open',
          cloId: 'clo-3',
          bloomLevel: 'Apply',
          orderIndex: 2,
        }),
        buildSavedPaperQuestion({
          questionId: 'q3',
          structureSlotId: 's-clo2',
          cloId: 'clo-2',
          bloomLevel: 'Analyze',
          orderIndex: 3,
        }),
      ],
    })
    expect(paperReady(mismatchedPinnedPaper, legacyBp, clos, mixedBlueprint)).toBe(false)

    const mismatchedBloomPaper = buildPaper({
      structureId: 'bp-mixed',
      questions: [
        buildSavedPaperQuestion({
          questionId: 'q1',
          structureSlotId: 's-clo1',
          cloId: 'clo-1',
          bloomLevel: 'Apply',
          orderIndex: 1,
        }),
        buildSavedPaperQuestion({
          questionId: 'q2',
          structureSlotId: 's-open',
          cloId: 'clo-3',
          bloomLevel: 'Apply',
          orderIndex: 2,
        }),
        buildSavedPaperQuestion({
          questionId: 'q3',
          structureSlotId: 's-clo2',
          cloId: 'clo-2',
          bloomLevel: 'Apply',
          orderIndex: 3,
        }),
      ],
    })
    expect(paperReady(mismatchedBloomPaper, legacyBp, clos, mixedBlueprint)).toBe(false)

    // Bipartite matching: [CLO1/Apply, CLO1/Create, CLO2/Analyze] fits [CLO1/Apply, null/null, CLO2/Analyze]
    const slots = initialSlots(legacyBp, resolvedClos, undefined, mixedBlueprint)
    const feasibleItems = [
      { difficulty: 'medium' as const, questionTypeId: 'qt-theory', cloId: 'clo-1', bloomLevel: 'Apply' as const },
      { difficulty: 'medium' as const, questionTypeId: 'qt-theory', cloId: 'clo-1', bloomLevel: 'Create' as const },
      { difficulty: 'medium' as const, questionTypeId: 'qt-theory', cloId: 'clo-2', bloomLevel: 'Analyze' as const },
    ]
    expect(canFitBankSelection(slots, feasibleItems)).toBe(true)

    const plan = placementPlan(
      slots,
      feasibleItems.map((entry, idx) => ({
        difficulty: entry.difficulty,
        question: buildValidDraft({
          id: `bank-${idx}`,
          originId: `bank-${idx}`,
          cloId: entry.cloId,
          questionTypeId: entry.questionTypeId,
          bloomLevel: entry.bloomLevel,
        }),
      })),
    )
    expect(new Set(plan.map((p) => p.target))).toEqual(new Set([0, 1, 2]))
    expect(plan[0].target).toBe(0)
    expect(plan[1].target).toBe(1)
    expect(plan[2].target).toBe(2)

    // Wrong Bloom for pinned s-clo2 (Apply instead of Analyze) must fail both canFitBankSelection and placementPlan
    const wrongBloomItems = [
      { difficulty: 'medium' as const, questionTypeId: 'qt-theory', cloId: 'clo-1', bloomLevel: 'Apply' as const },
      { difficulty: 'medium' as const, questionTypeId: 'qt-theory', cloId: 'clo-1', bloomLevel: 'Apply' as const },
      { difficulty: 'medium' as const, questionTypeId: 'qt-theory', cloId: 'clo-2', bloomLevel: 'Apply' as const },
    ]
    expect(canFitBankSelection(slots, wrongBloomItems)).toBe(false)
    expect(() =>
      placementPlan(
        slots,
        wrongBloomItems.map((entry, idx) => ({
          difficulty: entry.difficulty,
          question: buildValidDraft({
            id: `wrong-bloom-${idx}`,
            originId: `wrong-bloom-${idx}`,
            cloId: entry.cloId,
            questionTypeId: entry.questionTypeId,
            bloomLevel: entry.bloomLevel,
          }),
        })),
      ),
    ).toThrow(/Khung đề thi thật/)

    // Infeasible selection: two CLO3 items cannot both fit into 1 wildcard slot
    const infeasibleItems = [
      { difficulty: 'medium' as const, questionTypeId: 'qt-theory', cloId: 'clo-3', bloomLevel: 'Apply' as const },
      { difficulty: 'medium' as const, questionTypeId: 'qt-theory', cloId: 'clo-3', bloomLevel: 'Apply' as const },
      { difficulty: 'medium' as const, questionTypeId: 'qt-theory', cloId: 'clo-2', bloomLevel: 'Analyze' as const },
    ]
    expect(canFitBankSelection(slots, infeasibleItems)).toBe(false)
    expect(() =>
      placementPlan(
        slots,
        infeasibleItems.map((entry, idx) => ({
          difficulty: entry.difficulty,
          question: buildValidDraft({
            id: `bad-${idx}`,
            originId: `bad-${idx}`,
            cloId: entry.cloId,
            questionTypeId: entry.questionTypeId,
            bloomLevel: entry.bloomLevel,
          }),
        })),
      ),
    ).toThrow(/Khung đề thi thật/)
  })

  it('4. ExamAuthoringPage can attach an independent draft to a matching request and keeps the dialog open if submission fails', async () => {
    const bp = buildOfficialBlueprintV3()
    const nonUrgentDeadline = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString()
    const assignment: ExamAuthoringAssignment = {
      id: 'assign-1',
      lecturerId: 'lec-me',
      lecturerName: 'Giảng viên Kiểm thử',
      structureId: bp.id,
      sessionId: 'session-1',
      courseId: 'course-1',
      courseCode: 'SWP391',
      setCount: 4,
      deadline: nonUrgentDeadline,
      notes: null,
      assignedAt: '2026-11-01T00:00:00Z',
      blueprint: {
        name: bp.name,
        totalQuestions: 2,
        durationMinutes: 15,
        easyCount: 0,
        mediumCount: 2,
        hardCount: 0,
        cloIds: ['clo-1'],
      },
      draft: 1,
      pending: 0,
      needsRevision: 0,
      rejected: 0,
      approved: 2,
      handedOver: 2,
    }
    const preparation: ExamPreparation = {
      id: 'prep-1',
      sessionId: 'session-1',
      title: 'Thi thật SWP391 FE',
      courseId: 'course-1',
      courseCode: 'SWP391',
      semesterId: 'sem-1',
      semesterCode: 'FA26',
      examStructureId: bp.id,
      status: 'IN_PROGRESS',
      requiredSetCount: 3,
      approvedSetCount: 2,
      handedOverSetCount: 2,
      deadline: nonUrgentDeadline,
      notes: null,
      requestedAt: '2026-11-01T00:00:00Z',
      handedOverAt: null,
      assignments: [assignment],
    }

    vi.mocked(examPreparationService.list).mockResolvedValue([preparation])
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
    vi.mocked(courseService.getLecturerCourses).mockResolvedValue([
      { id: 'course-1', code: 'SWP391', name: 'Software Development Project' },
      { id: 'course-2', code: 'ZZZ200', name: 'Môn kiểm thử bộ lọc' },
    ])
    vi.mocked(officialBlueprintService.getActive).mockResolvedValue({
      hasBlueprint: true,
      blueprint: bp,
    })
    vi.mocked(courseCloService.list).mockResolvedValue([buildClo('clo-1', 'CLO1', 1)])
    vi.mocked(courseQuestionTypeService.list).mockResolvedValue([
      buildQuestionType('qt-theory', 'THEORY', 'Lý thuyết cốt lõi', 1),
    ])

    // A request spanning more than one normal page must keep all its papers together.
    const noiseItems: ExamSetBankItemDto[] = [
      ...Array.from({ length: 6 }, (_, idx) =>
        buildBankItem({
          id: `assigned-${idx}`,
          setCode: `ASSIGN-${idx}`,
          assignmentId: 'assign-1',
          createdBy: 'lec-me',
          status: idx < 2 ? 'OFFICIAL' : 'DRAFT',
          expectedQuestionCount: 2,
          questionCount: idx < 3 ? 2 : idx === 3 ? 1 : 3,
        }),
      ),
      ...Array.from({ length: 3 }, (_, idx) =>
        buildBankItem({
          id: `sample-${idx}`,
          setCode: `SAMPLE-${idx}`,
          assignmentId: null,
          isSampleSet: true,
          createdBy: 'lec-me',
        }),
      ),
      ...Array.from({ length: 3 }, (_, idx) =>
        buildBankItem({
          id: `other-${idx}`,
          setCode: `OTHER-${idx}`,
          assignmentId: null,
          isSampleSet: false,
          createdBy: 'lec-other',
        }),
      ),
    ]
    const ownProactiveDraft = buildBankItem({
      id: 'pro-me-1',
      setCode: 'PRO-ME-01',
      structureId: bp.id,
      status: 'DRAFT',
      assignmentId: null,
      isSampleSet: false,
      createdBy: 'lec-me',
      questionCount: 2,
    })

    vi.mocked(examSetBankService.list).mockImplementation(async (courseId) => courseId === 'course-2' ? ({
      items: [buildBankItem({ ...ownProactiveDraft, id: 'pro-course-2', courseId: 'course-2', setCode: 'PRO-COURSE-2' })],
      totalCount: 1,
      pageNumber: 1,
      pageSize: 100,
      totalPages: 1,
    }) : ({
      items: [...noiseItems, ownProactiveDraft, buildBankItem({
        ...ownProactiveDraft,
        id: 'pro-me-2',
        setCode: 'PRO-ME-02',
        status: 'NEEDS_REVISION',
        questionCount: 0,
      }), ...Array.from({ length: 6 }, (_, index) => buildBankItem({
        ...ownProactiveDraft,
        id: `pro-approved-${index}`,
        setCode: `PRO-APPROVED-${index}`,
        status: 'OFFICIAL',
      }))],
      totalCount: 20,
      pageNumber: 1,
      pageSize: 100,
      totalPages: 1,
    }))

    vi.mocked(examPreparationService.submitAssignment).mockRejectedValue({
      status: 422,
      title: 'Unprocessable Entity',
      code: 'YELLOW_OVERLAP_THRESHOLD_EXCEEDED',
      detail:
        'YELLOW_OVERLAP_THRESHOLD_EXCEEDED: Tỷ lệ câu hỏi trùng chờ duyệt vượt quá 70% (2/2 câu).',
    })

    render(
      <MemoryRouter initialEntries={['/lecturer/exam-authoring']}>
        <ExamAuthoringPage />
      </MemoryRouter>,
    )

    expect(await screen.findByText('ASSIGN-0')).toBeInTheDocument()
    expect(examSetBankService.list).toHaveBeenCalledWith(
      'course-1',
      { pageNumber: 1, pageSize: 100 },
      expect.any(AbortSignal),
    )
    expect(screen.getByText('ASSIGN-0')).toBeInTheDocument()
    expect(screen.getByText('ASSIGN-5')).toBeInTheDocument()
    expect(screen.queryByRole('navigation', { name: 'Phân trang bộ đề' })).not.toBeInTheDocument()
    expect(screen.getAllByText('Đã soạn 3/4 bộ').length).toBeGreaterThan(0)
    expect(screen.queryByRole('button', { name: 'Lọc theo môn học' })).not.toBeInTheDocument()
    fireEvent.click(within(screen.getByRole('tablist', { name: 'Trạng thái yêu cầu soạn đề' }))
      .getByRole('tab', { name: /Đang chuẩn bị/ }))
    expect(screen.queryByRole('checkbox', { name: 'Chọn bộ đề ASSIGN-3' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('checkbox', { name: 'Chọn bộ đề ASSIGN-2' }))
    fireEvent.click(screen.getByRole('button', { name: 'Gửi duyệt (1)' }))
    const mixedDialog = await screen.findByRole('dialog', { name: 'Gửi duyệt bộ đề' })
    const mixedSubmit = within(mixedDialog).getByRole('button', { name: 'Gửi duyệt' })
    expect(within(mixedDialog).getByRole('checkbox', { name: /ASSIGN-2/ })).toBeChecked()
    expect(within(mixedDialog).queryByRole('checkbox', { name: /PRO-COURSE-2|PRO-ME-02/ })).not.toBeInTheDocument()
    expect(mixedSubmit).toBeDisabled()
    fireEvent.click(within(mixedDialog).getByRole('checkbox', { name: /PRO-ME-01/ }))
    expect(mixedSubmit).toBeEnabled()
    fireEvent.click(mixedSubmit)
    await waitFor(() => expect(examPreparationService.submitAssignment).toHaveBeenCalledWith('assign-1', ['assigned-2', 'pro-me-1'], true))
    await waitFor(() => expect(within(mixedDialog).getByRole('button', { name: 'Hủy' })).toBeEnabled())
    fireEvent.click(within(mixedDialog).getByRole('button', { name: 'Hủy' }))
    expect(screen.queryByText('SAMPLE-0')).toBeNull()
    expect(screen.queryByText('OTHER-0')).toBeNull()

    fireEvent.click(screen.getByRole('tab', { name: /Đề chủ động/ }))
    expect(screen.queryByText('ASSIGN-0')).not.toBeInTheDocument()
    const courseFilter = screen.getByRole('button', { name: 'Lọc theo môn học' })
    expect(courseFilter).toHaveTextContent('Tất cả môn')
    fireEvent.click(courseFilter)
    fireEvent.click(await screen.findByRole('option', { name: 'ZZZ200 · Môn kiểm thử bộ lọc' }))
    expect(screen.getByText('PRO-COURSE-2')).toBeInTheDocument()
    expect(screen.queryByText('PRO-ME-01')).not.toBeInTheDocument()
    fireEvent.click(courseFilter)
    fireEvent.click(await screen.findByRole('option', { name: 'Tất cả môn' }))
    expect(screen.getByRole('checkbox', { name: 'Chọn bộ đề PRO-ME-01' })).toBeInTheDocument()
    const paperStatusTabs = screen.getByRole('tablist', { name: 'Trạng thái bộ đề chủ động' })
    expect(within(paperStatusTabs).getAllByRole('tab').at(-1)).toHaveTextContent('Tất cả')
    fireEvent.click(within(paperStatusTabs).getByRole('tab', { name: /Cần chỉnh sửa/ }))
    const incompletePaper = screen.getByRole('group', { name: 'Bộ đề PRO-ME-02' })
    expect(within(incompletePaper).queryByRole('checkbox')).not.toBeInTheDocument()
    expect(within(incompletePaper).queryByRole('button', { name: /Gửi duyệt/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('tablist', { name: 'Trạng thái yêu cầu soạn đề' })).not.toBeInTheDocument()
    fireEvent.click(within(paperStatusTabs).getByRole('tab', { name: /Đã duyệt/ }))
    expect(screen.queryByText('PRO-ME-01')).not.toBeInTheDocument()
    expect(screen.getByText('6 bộ đã duyệt')).toBeInTheDocument()
    expect(screen.getByText('PRO-APPROVED-5')).toBeInTheDocument()
    expect(screen.queryByRole('navigation', { name: 'Phân trang bộ đề' })).not.toBeInTheDocument()
    fireEvent.click(within(paperStatusTabs).getByRole('tab', { name: /Bản nháp/ }))
    expect(screen.getAllByText('1 bản nháp')).toHaveLength(2)
    const independentGroupHeader = screen.getByRole('group', { name: /Thao tác nhóm SWP391/ })
    const independentPaper = screen.getByRole('checkbox', { name: 'Chọn bộ đề PRO-ME-01' })
    fireEvent.click(within(independentGroupHeader).getByRole('button', { name: 'Chọn tất cả' }))
    expect(independentPaper).toBeChecked()
    fireEvent.click(within(independentGroupHeader).getByRole('button', { name: 'Bỏ chọn' }))
    expect(independentPaper).not.toBeChecked()
    fireEvent.click(independentPaper)
    expect(screen.getAllByRole('button', { name: /Gửi duyệt/ })).toHaveLength(1)
    fireEvent.click(within(independentGroupHeader).getByRole('button', { name: 'Gửi duyệt (1)' }))
    const confirmDialog = await screen.findByRole('dialog', { name: 'Gửi duyệt bộ đề' })
    expect(within(confirmDialog).getByText('PRO-ME-01')).toBeInTheDocument()
    expect(within(confirmDialog).getByText('Không theo yêu cầu')).toBeInTheDocument()
    fireEvent.click(within(confirmDialog).getByRole('button', { name: 'Yêu cầu soạn đề' }))
    expect(await screen.findByRole('option', { name: 'Không theo yêu cầu' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('option', { name: /Thi thật SWP391 FE.*còn thiếu 2 bộ/ }))
    const submitFromIndependent = within(confirmDialog).getByRole('button', { name: 'Gửi duyệt' })
    expect(within(confirmDialog).getByRole('checkbox', { name: /PRO-ME-01/ })).toBeChecked()
    expect(within(confirmDialog).getByRole('status')).toHaveTextContent('Đã chọn 1/2 bộ cần nộp')
    expect(submitFromIndependent).toBeDisabled()
    fireEvent.click(within(confirmDialog).getByRole('checkbox', { name: /ASSIGN-2/ }))
    expect(submitFromIndependent).toBeEnabled()
    fireEvent.click(submitFromIndependent)
    await waitFor(() => expect(examPreparationService.submitAssignment).toHaveBeenCalledWith('assign-1', ['pro-me-1', 'assigned-2'], true))
  })

  it('5. ExamAuthoringDetailPage renders LoadingState modal while getVersion/questionTypes are pending instead of prematurely mounting legacy ExamPaperAuthoringDialog', async () => {
    const bpV3 = buildOfficialBlueprintV3()
    const clos = [buildClo('clo-1', 'CLO1', 1), buildClo('clo-2', 'CLO2', 2)]
    const qts = [
      buildQuestionType('qt-theory', 'THEORY', 'Lý thuyết cốt lõi', 1),
      buildQuestionType('qt-design', 'DESIGN', 'Thiết kế hệ thống', 2),
    ]
    const assignment: ExamAuthoringAssignment = {
      id: 'assign-1',
      lecturerId: 'lec-me',
      lecturerName: 'Giảng viên Kiểm thử',
      structureId: bpV3.id,
      sessionId: 'session-1',
      courseId: 'course-1',
      courseCode: 'SWP391',
      setCount: 2,
      deadline: '2026-12-20T00:00:00Z',
      notes: null,
      assignedAt: '2026-11-01T00:00:00Z',
      blueprint: {
        name: bpV3.name,
        totalQuestions: 2,
        durationMinutes: 15,
        easyCount: 0,
        mediumCount: 2,
        hardCount: 0,
        cloIds: [],
      },
      draft: 0,
      pending: 0,
      needsRevision: 0,
      rejected: 0,
      approved: 0,
      handedOver: 0,
    }
    const preparation: ExamPreparation = {
      id: 'prep-1',
      sessionId: 'session-1',
      title: 'Thi thật SWP391 FE',
      courseId: 'course-1',
      courseCode: 'SWP391',
      semesterId: 'sem-1',
      semesterCode: 'FA26',
      examStructureId: bpV3.id,
      status: 'IN_PROGRESS',
      requiredSetCount: 2,
      approvedSetCount: 0,
      handedOverSetCount: 0,
      deadline: '2026-12-20T00:00:00Z',
      notes: null,
      requestedAt: '2026-11-01T00:00:00Z',
      handedOverAt: null,
      assignments: [assignment],
    }
    const session: OfficialExamSession = {
      id: 'session-1',
      courseId: 'course-1',
      courseCode: 'SWP391',
      courseName: 'Software Development Project',
      semesterId: 'sem-1',
      examAttemptType: 'FE',
      examStructureId: bpV3.id,
      title: 'Thi thật SWP391 FE',
      examDate: '2026-12-25',
      hasFollowUp: false,
      maxFollowUpQuestions: 0,
      examInputMode: 'VoiceOnly',
      transcriptBufferSeconds: 0,
      status: 'scheduled',
    }

    vi.mocked(useExamPreparationDetail).mockReturnValue({
      data: {
        preparation,
        session,
        course: { id: 'course-1', code: 'SWP391', name: 'Software Development Project' },
        papers: [],
        clos,
      },
      loading: false,
      error: undefined,
      refresh: vi.fn(),
      updatePaper: vi.fn(),
    })

    let resolveBlueprint!: (value: OfficialBlueprintDto) => void
    let resolveQuestionTypes!: (value: CourseQuestionTypeDto[]) => void
    const deferredBlueprint = new Promise<OfficialBlueprintDto>((resolve) => {
      resolveBlueprint = resolve
    })
    const deferredQuestionTypes = new Promise<CourseQuestionTypeDto[]>((resolve) => {
      resolveQuestionTypes = resolve
    })

    vi.mocked(officialBlueprintService.getVersion).mockReturnValue(deferredBlueprint)
    vi.mocked(courseQuestionTypeService.list).mockReturnValue(deferredQuestionTypes)

    render(
      <MemoryRouter initialEntries={['/session-1/assign-1']}>
        <Routes>
          <Route path="/:sessionId/:assignmentId" element={<ExamAuthoringDetailPage />} />
        </Routes>
      </MemoryRouter>,
    )

    // Click "Tạo bộ đề" while getVersion & questionTypes are still pending
    const createButtons = screen.getAllByRole('button', { name: 'Tạo bộ đề' })
    fireEvent.click(createButtons[0])

    // Must display LoadingState modal and MUST NOT prematurely mount legacy ExamPaperAuthoringDialog
    expect(
      await screen.findByText('Đang tải Khung đề thi và danh sách loại câu hỏi…'),
    ).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Lưu bản nháp' })).toBeNull()
    expect(screen.queryByLabelText('Mã đề')).toBeNull()

    // Once v3 blueprint & questionTypes resolve, ExamPaperAuthoringDialog mounts with v3 Sections
    resolveBlueprint(bpV3)
    resolveQuestionTypes(qts)

    expect(await screen.findByRole('button', { name: 'Lưu bản nháp' })).toBeInTheDocument()
    expect(screen.queryByText('Đang tải Khung đề thi và danh sách loại câu hỏi…')).toBeNull()
    const slotTablist = screen.getByRole('tablist', { name: 'Các câu đang soạn' })
    expect(within(slotTablist).getByText(/Phần 1: Lý thuyết cốt lõi/)).toBeInTheDocument()
    expect(within(slotTablist).getByText(/Phần 2: Thiết kế hệ thống/)).toBeInTheDocument()
  })

  it.each([false, true])('6. Wave 1B: AuditEvidencePage (pending word: %s) distinguishes Kiosk auto-locked ticket (status=LOCKED & isLocked=false), blocks premature lock, and requires ConfirmDialog before One-Way Lock', async (pendingWord) => {
    const kioskLockedTicket: AuditEvidenceItem = {
      ticketId: 'ticket-kiosk-locked',
      studentCode: 'SE180701',
      fullName: 'Phạm Vi Phạm',
      seatNumber: 1,
      status: 'LOCKED',
      isLocked: false,
      aiScore: 4.5,
      finalScore: 4.5,
      confidenceScore: 0.65,
      isSuspicious: true,
      suspiciousReason: 'Rời cửa sổ quá 3 lần',
      audioR2Url: null,
      audioHashSha256: null,
      transcriptWhisper: 'Bài làm bị gián đoạn',
      cotTrace: 'Chưa hoàn thành đủ ý',
    }
    const readyTicket: AuditEvidenceItem = {
      ticketId: 'ticket-ready-lock',
      studentCode: 'SE180702',
      fullName: 'Lê Sẵn Sàng',
      seatNumber: 2,
      status: 'AUDITED',
      isLocked: false,
      aiScore: 4.8,
      finalScore: 5.5,
      confidenceScore: 0.68,
      isSuspicious: true,
      suspiciousReason: 'Đã hậu kiểm xong',
      audioR2Url: null,
      audioHashSha256: null,
      transcriptWhisper: 'Trả lời đầy đủ',
      cotTrace: 'Phân tích AI',
    }

    if (pendingWord) {
      readyTicket.mainSubmissions = [{
        ...readyTicket, submissionId: 'word-to-check', examQuestionId: 'q1',
        questionItemId: 'item1', questionItemPrompt: 'customs', orderIndex: 1,
        archetypeCode: 'ORAL_CLOZE_READ_ALOUD', requiresPronunciationReview: true,
      }] as AuditEvidenceItem['mainSubmissions']
    }
    vi.mocked(officialExamService.getAuditEvidence).mockResolvedValue([
      kioskLockedTicket,
      readyTicket,
    ])
    vi.mocked(officialExamService.confirmTicketAudit).mockResolvedValue({
      ticketId: 'ticket-ready-lock',
      ticketStatus: 'AUDITED',
      isLocked: false,
    } as never)

    render(
      <MemoryRouter initialEntries={['/lecturer/audit?shiftId=shift-1']}>
        <Routes>
          <Route path="/lecturer/audit" element={<AuditEvidencePage />} />
        </Routes>
      </MemoryRouter>,
    )

    // Vé Kiosk tự khóa hiển thị nhãn riêng và khóa nút lưu xác nhận hậu kiểm
    expect((await screen.findAllByText('Kiosk tự khóa (chờ xử lý)')).length).toBeGreaterThanOrEqual(
      1,
    )
    const lockBtn = screen.getByRole('button', { name: 'Lưu xác nhận hậu kiểm' })
    expect(lockBtn).toBeDisabled()

    // Chọn vé AUDITED đủ điều kiện -> xác nhận hậu kiểm nhưng vẫn để điểm mở tới khi khóa sổ toàn ca
    fireEvent.click(screen.getByRole('button', { name: /SE180702/ }))
    const enabledLockBtn = screen.getByRole('button', { name: 'Lưu xác nhận hậu kiểm' })
    expect(enabledLockBtn).toBeEnabled()
    fireEvent.click(enabledLockBtn)

    expect(officialExamService.lockTicket).not.toHaveBeenCalled()
    if (pendingWord) {
      const dialog = within(await screen.findByRole('alertdialog'))
      expect(dialog.getByRole('heading').textContent).toMatch(/cần xác nhận/)
      fireEvent.click(dialog.getByRole('button', { name: 'Kiểm tra lại' }))
      expect(officialExamService.lockTicket).not.toHaveBeenCalled()
      fireEvent.click(enabledLockBtn)
      const confirmation = within(await screen.findByRole('alertdialog'))
      fireEvent.click(confirmation.getByRole('button', { name: 'Lưu xác nhận hậu kiểm' }))
      await waitFor(() => expect(officialExamService.confirmTicketAudit).toHaveBeenCalledWith(
        'ticket-ready-lock',
        { acceptedPronunciationIds: ['word-to-check'] },
      ))
      return
    }
    expect(await screen.findByText('Lưu xác nhận hậu kiểm?')).toBeInTheDocument()
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Lưu xác nhận hậu kiểm' }))

    await waitFor(() =>
      expect(officialExamService.confirmTicketAudit).toHaveBeenCalledWith('ticket-ready-lock', {}),
    )
    expect(officialExamService.lockTicket).not.toHaveBeenCalled()
  })

  it.each([
    [0, 0, 2, 1, 'Chờ gửi duyệt'],
    [1, 0, 1, 1, 'Chờ gửi duyệt'],
    [1, 0, 0, 1, 'Còn thiếu'],
    [1, 1, 0, 1, 'Chờ duyệt'],
    [2, 0, 0, -1, 'Hoàn thành'],
    [0, 0, 2, -1, 'Quá hạn'],
  ] as const)('syncs request status for approved=%i pending=%i drafts=%i days=%i (%s)', async (approved, pending, draft, days, label) => {
    const bp = buildOfficialBlueprintV3()
    vi.mocked(examPreparationService.list).mockResolvedValue([])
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
    vi.mocked(courseService.getLecturerCourses).mockResolvedValue([
      { id: 'course-1', code: 'SWP391', name: 'Software Development Project' },
    ])
    vi.mocked(examSetBankService.listAuthoringAssignments).mockResolvedValue([
      {
        id: 'bank-assign-1',
        courseId: 'course-1',
        sessionId: null,
        sessionTitle: null,
        isBankAssignment: true,
        structureId: bp.id,
        structureName: 'Khung đề thi thật v3',
        structureVersion: 3,
        lecturerId: 'lec-me',
        lecturerName: 'Giảng viên Kiểm thử',
        assignedBy: 'tbm-1',
        setCount: 2,
        deadline: new Date(Date.now() + days * 86400000).toISOString(),
        notes: 'Nạp trước vào kho môn cho học kỳ FA26',
        assignedAt: '2026-12-01T00:00:00Z',
        draft,
        pending,
        needsRevision: 0,
        rejected: 0,
        approved,
      },
    ])
    vi.mocked(officialBlueprintService.getActive).mockResolvedValue({ hasBlueprint: true, blueprint: bp })
    vi.mocked(examSetBankService.list).mockResolvedValue({
      items: [0, 1].map(index => buildBankItem({
        id: 'paper-' + index, assignmentId: 'bank-assign-1', structureId: bp.id,
        expectedQuestionCount: 2, questionCount: index < draft ? 2 : 1,
      })),
      totalCount: 2, pageNumber: 1, pageSize: 100, totalPages: 1,
    })
    render(<MemoryRouter><ExamAuthoringPage /></MemoryRouter>)
    const requests = await screen.findByRole('region', { name: 'Yêu cầu soạn đề' })
    await waitFor(() => expect(within(requests).getAllByText(label).length).toBeGreaterThan(0))
    const group = label === 'Quá hạn' ? 'Đã đóng'
      : label === 'Chờ gửi duyệt' || label === 'Còn thiếu' ? 'Đang chuẩn bị' : label
    expect(await screen.findByRole('tab', { name: new RegExp(group), selected: true })).toBeVisible()
    expect(await screen.findByRole('button', { name: new RegExp(label + '.*Đã (soạn|nộp)') })).toBeVisible()
  })

  it('7. Wave 2C: ExamAuthoringPage lists TBM bank authoring assignments (sessionId=null), opens authoring dialog bound to assignmentId, and only enables withdrawal for REJECTED proactive papers', async ({ onTestFinished }) => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-15T00:00:00Z'))
    onTestFinished(() => { clock.mockRestore() })
    const bp = buildOfficialBlueprintV3()
    vi.mocked(examPreparationService.list).mockResolvedValue([])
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
    vi.mocked(courseService.getLecturerCourses).mockResolvedValue([
      { id: 'course-1', code: 'SWP391', name: 'Software Development Project' },
    ])
    vi.mocked(examSetBankService.listAuthoringAssignments).mockResolvedValue([
      {
        id: 'bank-assign-1',
        courseId: 'course-1',
        sessionId: null,
        sessionTitle: null,
        isBankAssignment: true,
        structureId: bp.id,
        structureName: 'Khung đề thi thật v3',
        structureVersion: 3,
        lecturerId: 'lec-me',
        lecturerName: 'Giảng viên Kiểm thử',
        assignedBy: 'tbm-1',
        setCount: 4,
        deadline: new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString(),
        notes: 'Nạp trước vào kho môn cho học kỳ FA26',
        assignedAt: '2026-12-01T00:00:00Z',
        draft: 1,
        pending: 1,
        needsRevision: 0,
        rejected: 0,
        approved: 2,
      },
    ])
    vi.mocked(officialBlueprintService.getVersion).mockResolvedValue(bp)
    vi.mocked(officialBlueprintService.getActive).mockResolvedValue({
      hasBlueprint: true,
      blueprint: bp,
    })
    vi.mocked(courseCloService.list).mockResolvedValue([
      buildClo('clo-1', 'CLO1', 1),
      buildClo('clo-2', 'CLO2', 2),
    ])
    vi.mocked(courseQuestionTypeService.list).mockResolvedValue([
      buildQuestionType('qt-theory', 'THEORY', 'Lý thuyết cốt lõi', 1),
      buildQuestionType('qt-design', 'DESIGN', 'Thiết kế hệ thống', 2),
    ])
    vi.mocked(examSetBankService.list).mockResolvedValue({
      items: [
        buildBankItem({
          id: 'pro-rejected-1',
          setCode: 'PRO-REJ-01',
          status: 'REJECTED',
          assignmentId: null,
          createdBy: 'lec-me',
        }),
      ],
      totalCount: 1,
      pageNumber: 1,
      pageSize: 100,
      totalPages: 1,
    })
    vi.mocked(examPreparationService.createPaper).mockResolvedValue(
      buildPaper({
        id: 'created-bank-paper',
        assignmentId: 'bank-assign-1',
        sessionId: null,
        setCode: 'SWP391-BANK-01',
      }),
    )
    vi.mocked(examPreparationService.savePaper).mockResolvedValue({})

    render(
      <MemoryRouter initialEntries={['/lecturer/exam-authoring']}>
        <ExamAuthoringPage />
      </MemoryRouter>,
    )

    expect(await screen.findByText('Yêu cầu soạn đề')).toBeInTheDocument()
    const requestToggle = await screen.findByRole('button', { name: 'Xem tất cả yêu cầu' })
    expect(requestToggle).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(requestToggle)
    expect(await screen.findByRole('progressbar', { name: 'Tiến độ soạn bộ đề' })).toHaveAttribute('aria-valuenow', '3')
    fireEvent.click(screen.getByRole('button', { name: 'Xem khung đề' }))
    const blueprintDialog = await screen.findByRole('dialog', { name: 'Xem khung đề' })
    expect(await within(blueprintDialog).findByRole('heading', { name: bp.name })).toBeInTheDocument()
    expect(within(blueprintDialog).getByRole('heading', { name: bp.sections[0].title })).toBeInTheDocument()
    expect(within(blueprintDialog).queryByText('Bộ đề đã nộp')).not.toBeInTheDocument()
    fireEvent.click(within(blueprintDialog).getByRole('button', { name: 'Đóng' }))
    expect(examSetBankService.listAuthoringAssignments).toHaveBeenCalledWith(
      'course-1',
      { bankOnly: true },
      expect.any(AbortSignal),
    )

    fireEvent.click(screen.getByRole('button', { name: 'Tạo bộ đề' }))
    const createDialog = await screen.findByRole('dialog', { name: 'Tạo bộ đề' })
    expect(within(createDialog).getByRole('button', { name: 'Tiếp tục' })).toBeDisabled()
    expect(within(createDialog).queryByRole('button', { name: 'Chọn môn học' })).not.toBeInTheDocument()
    fireEvent.click(within(createDialog).getByRole('button', { name: /yêu cầu soạn đề/i }))
    fireEvent.click(await screen.findByRole('option', { name: 'Không theo yêu cầu' }))
    expect(within(createDialog).getByRole('button', { name: 'Chọn môn học' })).toBeEnabled()
    expect(within(createDialog).getByRole('button', { name: 'Chọn khung đề' })).toBeDisabled()
    expect(within(createDialog).getByRole('button', { name: 'Tiếp tục' })).toBeDisabled()
    fireEvent.click(within(createDialog).getByRole('button', { name: /yêu cầu soạn đề/i }))
    fireEvent.click(await screen.findByRole('option', { name: /Cần soạn thêm 1 bộ/ }))
    expect(within(createDialog).getByText('Cần soạn thêm 1 bộ')).toBeInTheDocument()
    expect(within(createDialog).queryByRole('button', { name: 'Chọn môn học' })).not.toBeInTheDocument()
    fireEvent.click(within(createDialog).getByRole('button', { name: 'Tiếp tục' }))
    expect(await screen.findByLabelText('Mã bộ đề nội bộ')).toHaveTextContent(
      'Hệ thống cấp mã khi lưu bản nháp',
    )
    expect(screen.queryByRole('textbox', { name: 'Mã đề' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Lưu bản nháp' }))

    await waitFor(() =>
      expect(examPreparationService.createPaper).toHaveBeenCalledWith(
        expect.objectContaining({
          assignmentId: 'bank-assign-1',
          structureId: bp.id,
          courseId: 'course-1',
          sessionId: null,
          setCode: '',
        }),
      ),
    )

    fireEvent.click(await screen.findByRole('tab', { name: /Đề chủ động/ }))
    fireEvent.click(screen.getByRole('tab', { name: /Từ chối/ }))
    expect(await screen.findByText('PRO-REJ-01')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Chỉnh sửa' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Thu hồi' })).toBeEnabled()
    expect(screen.queryByRole('button', { name: 'Gửi duyệt' })).toBeNull()
  })

  it('8. Wave 2C: AuditEvidencePage disables Excel/PDF export until shift is PUBLISHED and avoids duplicate Phần 1: Phần 1: section headings', async () => {
    expect(formatSectionHeading(1, 'Phần 1: Nền tảng')).toBe('Phần 1: Nền tảng')
    expect(formatSectionHeading(2, 'Thiết kế hệ thống')).toBe('Phần 2: Thiết kế hệ thống')
    expect(formatSectionHeading(1, 'Phần 1 - Lý thuyết')).toBe('Phần 1 - Lý thuyết')

    const unpublishedTicket: AuditEvidenceItem = {
      ticketId: 'ticket-unpub',
      studentCode: 'SE180801',
      fullName: 'Nguyễn Chưa Công Bố',
      seatNumber: 1,
      status: 'AUDITED',
      isLocked: true,
      aiScore: 7.5,
      finalScore: 8.0,
      confidenceScore: 0.9,
      isSuspicious: false,
      suspiciousReason: null,
      audioR2Url: null,
      audioHashSha256: null,
      transcriptWhisper: 'Nội dung trả lời',
      cotTrace: 'Phân tích AI',
      sectionOrderIndex: 1,
      sectionTitle: 'Phần 1: Nền tảng cốt lõi',
      questionTypeName: 'Lý thuyết',
      maxPoints: 10,
    }
    vi.mocked(officialExamService.getAuditEvidence).mockResolvedValueOnce([unpublishedTicket])

    const { unmount } = render(
      <MemoryRouter initialEntries={['/lecturer/audit?shiftId=shift-unpub']}>
        <Routes>
          <Route path="/lecturer/audit" element={<AuditEvidencePage />} />
        </Routes>
      </MemoryRouter>,
    )

    await screen.findByText('Phân nhóm hậu kiểm')
    fireEvent.click(screen.getByRole('tab', { name: /^Tất cả/ }))
    expect((await screen.findAllByText('Nguyễn Chưa Công Bố')).length).toBeGreaterThanOrEqual(1)
    expect(screen.queryByRole('button', { name: /Xuất Excel|Xuất PDF/i })).toBeNull()
    expect(screen.queryByText(/Phần 1:\s*Phần 1/)).toBeNull()
    expect(screen.getAllByText('Phần 1: Nền tảng cốt lõi').length).toBeGreaterThanOrEqual(1)
    unmount()

    vi.mocked(officialExamService.getAuditEvidence).mockResolvedValueOnce([
      { ...unpublishedTicket, status: 'PUBLISHED' },
    ])
    render(
      <MemoryRouter initialEntries={['/lecturer/audit?shiftId=shift-pub']}>
        <Routes>
          <Route path="/lecturer/audit" element={<AuditEvidencePage />} />
        </Routes>
      </MemoryRouter>,
    )
    await screen.findByText('Phân nhóm hậu kiểm')
    fireEvent.click(screen.getByRole('tab', { name: /^Tất cả/ }))
    expect((await screen.findAllByText('Nguyễn Chưa Công Bố')).length).toBeGreaterThanOrEqual(1)
    expect(screen.queryByRole('button', { name: /Xuất Excel/i })).toBeNull()
    expect(screen.queryByRole('button', { name: /Xuất PDF/i })).toBeNull()
  })

  it('9. AuditEvidencePage sorts shifts by priority, renders quick-select chips, auto-opens #1 shift without ?shiftId, and auto-switches from empty Cần can thiệp tab', async () => {
    vi.mocked(officialExamService.getShifts).mockResolvedValue([
      {
        id: 'shift-scheduled',
        sessionId: 'sess-1',
        shiftName: 'Ca Lên Lịch',
        roomLab: 'Lab 101',
        startTime: '2026-12-20T08:00:00Z',
        endTime: '2026-12-20T09:00:00Z',
        proctorUserId: null,
        examinerUserId: 'lec-me',
        examinerName: 'Giảng viên Kiểm thử',
        proctorName: null,
        status: 'scheduled',
        isGradesPublished: false,
      },
      {
        id: 'shift-published',
        sessionId: 'sess-1',
        shiftName: 'Ca Đã Công Bố',
        roomLab: 'Lab 102',
        startTime: '2026-12-18T08:00:00Z',
        endTime: '2026-12-18T09:00:00Z',
        proctorUserId: null,
        examinerUserId: 'lec-me',
        examinerName: 'Giảng viên Kiểm thử',
        proctorName: null,
        status: 'completed',
        isGradesPublished: true,
      },
      {
        id: 'shift-in-progress',
        sessionId: 'sess-1',
        shiftName: 'Ca Đang Thi',
        roomLab: 'Lab 103',
        startTime: '2026-12-19T08:00:00Z',
        endTime: '2026-12-19T09:00:00Z',
        proctorUserId: null,
        examinerUserId: 'lec-me',
        examinerName: 'Giảng viên Kiểm thử',
        proctorName: null,
        status: 'in_progress',
        isGradesPublished: false,
      },
      {
        id: 'shift-awaiting-audit',
        sessionId: 'sess-1',
        shiftName: 'Ca Chờ Hậu Kiểm',
        roomLab: 'Lab 104',
        startTime: '2026-12-19T07:00:00Z',
        endTime: '2026-12-19T08:00:00Z',
        proctorUserId: null,
        examinerUserId: 'lec-me',
        examinerName: 'Giảng viên Kiểm thử',
        proctorName: null,
        status: 'completed',
        isGradesPublished: false,
      },
    ])
    vi.mocked(officialExamService.getAuditEvidence).mockResolvedValue([
      {
        ticketId: 'ticket-clean-1',
        studentCode: 'SE181001',
        fullName: 'Trần Tin Cậy Cao',
        seatNumber: 1,
        status: 'AI_GRADED',
        isLocked: false,
        aiScore: 8.5,
        finalScore: 8.5,
        confidenceScore: 0.94,
        isSuspicious: false,
        suspiciousReason: null,
        audioR2Url: null,
        audioHashSha256: null,
        transcriptWhisper: 'Nội dung sạch tin cậy cao',
        cotTrace: 'Phân tích AI rõ ràng',
      },
    ])

    render(
      <MemoryRouter initialEntries={['/lecturer/audit']}>
        <Routes>
          <Route path="/lecturer/audit" element={<AuditEvidencePage />} />
        </Routes>
      </MemoryRouter>,
    )

    // Auto-opens shift-awaiting-audit without user clicking dropdown or "Mở ca thi"
    await waitFor(() =>
      expect(officialExamService.getAuditEvidence).toHaveBeenCalledWith('shift-awaiting-audit'),
    )
    // Auto-switches off empty "Cần can thiệp" tab so student evidence renders immediately
    expect(await screen.findByText('Nội dung sạch tin cậy cao')).toBeInTheDocument()

    // Quick-select chips follow priority order: completed & !published -> in_progress -> published -> scheduled
    const chipGroup = screen.getByRole('group', { name: 'Chọn nhanh ca thi hậu kiểm' })
    const chipLabels = within(chipGroup)
      .getAllByRole('button')
      .map((btn) => btn.textContent ?? '')
    expect(chipLabels[0]).toContain('Ca Chờ Hậu Kiểm')
    expect(chipLabels[1]).toContain('Ca Đang Thi')
    expect(chipLabels[2]).toContain('Ca Đã Công Bố')
    expect(chipLabels[3]).toContain('Ca Lên Lịch')
  })
})
