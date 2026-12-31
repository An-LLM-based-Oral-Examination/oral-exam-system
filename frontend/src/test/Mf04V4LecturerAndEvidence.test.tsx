import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { PaperBankDialog } from '@/components/official-exams/PaperBankDialog'
import { PaperQuestionFields } from '@/components/official-exams/PaperQuestionFields'
import { QuestionAudioStimulusField } from '@/components/official-exams/QuestionAudioStimulusField'
import {
  QuestionSubItemsEditor,
  type ExamQuestionItemDraft,
} from '@/components/official-exams/QuestionSubItemsEditor'
import { ExamPaperAuthoringDialog } from '@/components/official-exams/ExamPaperAuthoringDialog'
import { EditQuestionDraftDialog } from '@/components/question/EditQuestionDraftDialog'
import { AuditEvidencePage } from '@/pages/lecturer/AuditEvidencePage'
import { AppealManagementPage } from '@/pages/lecturer/AppealManagementPage'
import { AppealRegradeEvidenceDrawer } from '@/components/appeals/AppealRegradeEvidenceDrawer'
import {
  canFitBankSelection,
  createEmptySubItems,
  emptyQuestion,
  initialSlots,
  paperReady,
  questionErrors,
  slotToConstraints,
  touched,
  type QuestionSlot,
} from '@/lib/examPaperAuthoring'
import { useAuth } from '@/hooks/useAuth'
import { questionService } from '@/services/question.service'
import { examPreparationService } from '@/services/examPreparation.service'
import { officialExamService } from '@/services/officialExam.service'
import { courseCloService } from '@/services/courseClo.service'
import { courseQuestionTypeService } from '@/services/courseQuestionType.service'
import { appealsService } from '@/services/appeals.service'
import type { AuthContextType } from '@/context/auth-context'
import type { CourseClo } from '@/types/courseClo.types'
import type {
  AvailablePaperQuestion,
  ExamBlueprint,
  ExamPreparation,
} from '@/types/examPreparation.types'
import type { CourseQuestionTypeDto, OfficialBlueprintDto } from '@/types/mf04V3.types'
import type { AuditEvidenceItem } from '@/types/officialExam.types'
import type { Appeal } from '@/types/appeal.types'
import type { QuestionDetail, QuestionSummary } from '@/types/rubric.types'

vi.mock('@/hooks/useAuth', () => ({
  useAuth: vi.fn(),
}))

vi.mock('@/components/audio/WaveformPlayer', () => ({
  WaveformPlayer: ({
    submissionId,
    audioUrl,
  }: {
    submissionId?: string | null
    audioUrl?: string | null
  }) => (
    <div
      data-testid="mock-waveform-player"
      data-submission-id={submissionId ?? ''}
      data-audio-url={audioUrl ?? ''}
    >
      WaveformPlayer:{submissionId ?? 'none'}
    </div>
  ),
}))

vi.mock('@/services/question.service', () => ({
  questionService: {
    getQuestions: vi.fn(),
    getQuestionById: vi.fn(),
    uploadQuestionImage: vi.fn(),
    uploadQuestionAudio: vi.fn(),
    getQuestionAudioPreviewUrl: vi.fn(),
    updateDraft: vi.fn(),
    createDraft: vi.fn(),
    createPracticeQuestion: vi.fn(),
    generateFromClo: vi.fn(),
  },
}))

vi.mock('@/services/examPreparation.service', () => ({
  examPreparationService: {
    availableQuestions: vi.fn(),
    createPaper: vi.fn(),
    createQuestion: vi.fn(),
    savePaper: vi.fn(),
  },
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

vi.mock('@/services/courseClo.service', () => ({
  courseCloService: {
    list: vi.fn(),
  },
}))

vi.mock('@/services/courseQuestionType.service', () => ({
  courseQuestionTypeService: {
    list: vi.fn(),
  },
}))

vi.mock('@/services/appeals.service', () => ({
  appealsService: {
    list: vi.fn(),
    getById: vi.fn(),
    getEvidence: vi.fn(),
    getAllocationProposal: vi.fn(),
  },
}))

const COURSE_UUID = '11111111-1111-4111-8111-111111111111'
const CLO_1: CourseClo = {
  id: '22222222-2222-4222-8222-222222222221',
  courseId: COURSE_UUID,
  cloCode: 'CLO1',
  description: 'Nghe hiểu và phản biện tình huống kinh doanh',
  bloomLevel: 'Apply',
  orderIndex: 1,
  isActive: true,
  createdAt: '2026-10-01T00:00:00Z',
}

const SAMPLE_MODEL_ANSWER =
  'Trình bày đầy đủ nội dung cốt lõi của đoạn ngữ liệu, phân tích nguyên nhân, lập luận logic và nêu dẫn chứng phù hợp.'

const QT_STIMULUS: CourseQuestionTypeDto = {
  id: 'qt-stimulus',
  courseId: COURSE_UUID,
  code: 'LISTEN_MULTI',
  name: 'Bài nghe nhiều câu con',
  description: null,
  displayOrder: 1,
  isActive: true,
  usageCount: 0,
  archetypeCode: 'STIMULUS_MULTI_ORAL',
  createdBy: 'tbm-1',
  createdAt: '2026-10-01T00:00:00Z',
  updatedAt: '2026-10-01T00:00:00Z',
}

const QT_WRITING: CourseQuestionTypeDto = {
  id: 'qt-writing',
  courseId: COURSE_UUID,
  code: 'ESSAY',
  name: 'Viết luận ngắn',
  description: null,
  displayOrder: 2,
  isActive: true,
  usageCount: 0,
  archetypeCode: 'TEXT_WRITING',
  createdBy: 'tbm-1',
  createdAt: '2026-10-01T00:00:00Z',
  updatedAt: '2026-10-01T00:00:00Z',
}

function buildInstructorAuth(): AuthContextType {
  return {
    user: {
      id: '33333333-3333-4333-8333-333333333333',
      email: 'gv.v4@fpt.edu.vn',
      fullName: 'Giảng viên V4',
      role: 'Instructor',
    },
    token: 'token-v4',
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

function buildV4Blueprint(): OfficialBlueprintDto {
  return {
    id: 'bp-v4-1',
    courseId: COURSE_UUID,
    courseCode: 'ENW492',
    name: 'Khung đề nghe & viết v4.1',
    structureKind: 'OFFICIAL',
    version: 1,
    parentStructureId: null,
    totalQuestions: 2,
    easyCount: 0,
    mediumCount: 2,
    hardCount: 0,
    durationMinutes: 45,
    requiredSetCount: 2,
    isActive: true,
    isReferenced: false,
    createdBy: 'tbm-1',
    createdAt: '2026-10-01T00:00:00Z',
    sections: [
      {
        id: 'sec-1',
        orderIndex: 1,
        title: 'Phần Nghe & Trả lời',
        description: 'Nghe tối đa 2 lần và trả lời các câu hỏi con.',
        durationMinutes: 20,
        hasStrictSlotTimers: true,
        allowSlotCarryOver: true,
        slots: [
          {
            id: 'slot-stimulus',
            sectionId: 'sec-1',
            slotOrderInSection: 1,
            globalOrderIndex: 1,
            questionTypeId: QT_STIMULUS.id,
            questionTypeName: QT_STIMULUS.name,
            archetypeCode: 'STIMULUS_MULTI_ORAL',
            cloId: CLO_1.id,
            cloCode: CLO_1.cloCode,
            difficulty: 'medium',
            bloomLevel: 'Apply',
            maxPoints: 6,
            inputMode: 'VoiceOnly',
            transcriptBufferSeconds: null,
            hasFollowUp: false,
            maxFollowUpQuestions: 0,
            durationSeconds: 300,
            prepSeconds: 30,
            minSubItems: 2,
            maxSubItems: 4,
            gradingMode: 'TRANSCRIPT_RUBRIC',
            maxAudioPlays: 2,
            allowNotepad: true,
            keepStimulusVisible: true,
          },
        ],
      },
      {
        id: 'sec-2',
        orderIndex: 2,
        title: 'Phần Viết luận',
        description: null,
        durationMinutes: 25,
        hasStrictSlotTimers: false,
        allowSlotCarryOver: false,
        slots: [
          {
            id: 'slot-writing',
            sectionId: 'sec-2',
            slotOrderInSection: 1,
            globalOrderIndex: 2,
            questionTypeId: QT_WRITING.id,
            questionTypeName: QT_WRITING.name,
            archetypeCode: 'TEXT_WRITING',
            cloId: CLO_1.id,
            cloCode: CLO_1.cloCode,
            difficulty: 'medium',
            bloomLevel: 'Apply',
            maxPoints: 4,
            inputMode: 'VoiceOnly',
            transcriptBufferSeconds: null,
            hasFollowUp: false,
            maxFollowUpQuestions: 0,
            durationSeconds: null,
            prepSeconds: null,
            minSubItems: 0,
            maxSubItems: 0,
            gradingMode: 'TEXT_RUBRIC',
            maxAudioPlays: null,
            allowNotepad: false,
            keepStimulusVisible: false,
          },
        ],
      },
    ],
  }
}

describe('MF-04 v4.1 — GV Authoring & Evidence Panel', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(useAuth).mockReturnValue(buildInstructorAuth())
    vi.mocked(officialExamService.getShifts).mockResolvedValue([])
  })

  it('PaperBankDialog chặn câu ngoài biên [minSubItems..maxSubItems] và câu thiếu Audio khi slot yêu cầu maxAudioPlays != null', async () => {
    const slot: QuestionSlot = {
      difficulty: 'medium',
      question: emptyQuestion(CLO_1.id),
      step: 1,
      structureSlotId: 'slot-listen',
      questionTypeId: QT_STIMULUS.id,
      questionTypeName: QT_STIMULUS.name,
      archetypeCode: 'STIMULUS_MULTI_ORAL',
      targetCloId: CLO_1.id,
      targetCloCode: CLO_1.cloCode,
      bloomLevel: 'Apply',
      maxPoints: 6,
      minSubItems: 3,
      maxSubItems: 5,
      maxAudioPlays: 2,
    }
    const blueprint: ExamBlueprint = {
      id: 'bp-listen',
      name: 'Blueprint Nghe',
      totalQuestions: 1,
      durationMinutes: 20,
      easyCount: 0,
      mediumCount: 1,
      hardCount: 0,
      cloIds: [CLO_1.id],
    }

    const bankItems: QuestionSummary[] = [
      {
        id: 'q-valid',
        courseId: COURSE_UUID,
        courseCode: 'ENW492',
        title: 'Bài nghe hợp lệ 4 câu con',
        difficulty: 'medium',
        bloomLevel: 'Apply',
        source: 'manual',
        approvalStatus: 'APPROVED',
        submittedBy: 'gv-1',
        approvedBy: 'tbm-1',
        createdAt: '2026-10-01T00:00:00Z',
        totalRubricScore: 10,
        isActive: true,
        cloId: CLO_1.id,
        cloCode: CLO_1.cloCode,
        questionTypeId: QT_STIMULUS.id,
        questionTypeName: QT_STIMULUS.name,
        archetypeCode: 'STIMULUS_MULTI_ORAL',
        hasAudio: true,
        itemCount: 4,
      },
      {
        id: 'q-out-corridor',
        courseId: COURSE_UUID,
        courseCode: 'ENW492',
        title: 'Bài nghe chỉ có 2 câu con',
        difficulty: 'medium',
        bloomLevel: 'Apply',
        source: 'manual',
        approvalStatus: 'APPROVED',
        submittedBy: 'gv-1',
        approvedBy: 'tbm-1',
        createdAt: '2026-10-01T00:00:00Z',
        totalRubricScore: 10,
        isActive: true,
        cloId: CLO_1.id,
        cloCode: CLO_1.cloCode,
        questionTypeId: QT_STIMULUS.id,
        questionTypeName: QT_STIMULUS.name,
        archetypeCode: 'STIMULUS_MULTI_ORAL',
        hasAudio: true,
        itemCount: 2,
      },
      {
        id: 'q-missing-audio',
        courseId: COURSE_UUID,
        courseCode: 'ENW492',
        title: 'Bài đọc 4 câu con chưa có Audio',
        difficulty: 'medium',
        bloomLevel: 'Apply',
        source: 'manual',
        approvalStatus: 'APPROVED',
        submittedBy: 'gv-1',
        approvedBy: 'tbm-1',
        createdAt: '2026-10-01T00:00:00Z',
        totalRubricScore: 10,
        isActive: true,
        cloId: CLO_1.id,
        cloCode: CLO_1.cloCode,
        questionTypeId: QT_STIMULUS.id,
        questionTypeName: QT_STIMULUS.name,
        archetypeCode: 'STIMULUS_MULTI_ORAL',
        hasAudio: false,
        itemCount: 4,
      },
    ]

    const usageRows: AvailablePaperQuestion[] = bankItems.map((item) => ({
      questionId: item.id,
      sourceQuestionId: item.id,
      questionTypeId: item.questionTypeId,
      questionTypeName: item.questionTypeName,
      archetypeCode: item.archetypeCode,
      hasAudio: item.hasAudio,
      itemCount: item.itemCount,
      usedCount: 0,
      maxUses: 3,
      remainingUses: 3,
      canSelect: true,
      disabledReason: null,
    }))

    vi.mocked(questionService.getQuestions).mockResolvedValue({
      items: bankItems,
      totalCount: bankItems.length,
      pageNumber: 1,
      pageSize: 100,
      totalPages: 1,
    })
    vi.mocked(examPreparationService.availableQuestions).mockResolvedValue(usageRows)

    render(
      <PaperBankDialog
        courseId={COURSE_UUID}
        blueprint={blueprint}
        clos={[CLO_1]}
        slots={[slot]}
        activeSlot={slot}
        questionTypes={[QT_STIMULUS]}
        onClose={vi.fn()}
        onApply={vi.fn()}
      />,
    )

    await waitFor(() => {
      expect(screen.getByText('Bài nghe hợp lệ 4 câu con')).toBeInTheDocument()
    })

    expect(screen.getByLabelText('Chọn Bài nghe hợp lệ 4 câu con')).not.toBeDisabled()
    expect(screen.getByLabelText('Chọn Bài nghe chỉ có 2 câu con')).toBeDisabled()
    expect(
      screen.getByText('Số câu con (2) ngoài khung TBM (3–5 câu)'),
    ).toBeInTheDocument()
    expect(screen.getByLabelText('Chọn Bài đọc 4 câu con chưa có Audio')).toBeDisabled()
    expect(
      screen.getByText('Vị trí yêu cầu file Audio bài nghe nhưng câu hỏi chưa đính kèm Audio'),
    ).toBeInTheDocument()

    expect(
      canFitBankSelection([slot], [
        {
          difficulty: 'medium',
          questionTypeId: QT_STIMULUS.id,
          cloId: CLO_1.id,
          bloomLevel: 'Apply',
          itemCount: 4,
          hasAudio: true,
        },
      ]),
    ).toBe(true)
    expect(
      canFitBankSelection([slot], [
        {
          difficulty: 'medium',
          questionTypeId: QT_STIMULUS.id,
          cloId: CLO_1.id,
          bloomLevel: 'Apply',
          itemCount: 2,
          hasAudio: true,
        },
      ]),
    ).toBe(false)
    expect(
      canFitBankSelection([slot], [
        {
          difficulty: 'medium',
          questionTypeId: QT_STIMULUS.id,
          cloId: CLO_1.id,
          bloomLevel: 'Apply',
          itemCount: 4,
          hasAudio: false,
        },
      ]),
    ).toBe(false)
  })

  it('Câu hỏi STIMULUS_MULTI_ORAL chọn từ Ngân hàng bị khóa cứng 100% read-only cả Audio, 4 trường câu con và Rubric', async () => {
    vi.mocked(questionService.getQuestionAudioPreviewUrl).mockResolvedValue({
      audioObjectKey: 'questions/audio/clip-bank-01.mp3',
      downloadUrl: 'https://r2-presigned.example/clip-bank-01.mp3?sig=1',
      expiresAt: '2026-12-02T14:00:00Z',
    })

    const bankSlot: QuestionSlot = {
      difficulty: 'medium',
      step: 1,
      structureSlotId: 'slot-stimulus',
      questionTypeId: QT_STIMULUS.id,
      questionTypeName: QT_STIMULUS.name,
      archetypeCode: 'STIMULUS_MULTI_ORAL',
      targetCloId: CLO_1.id,
      targetCloCode: CLO_1.cloCode,
      bloomLevel: 'Apply',
      maxPoints: 6,
      minSubItems: 2,
      maxSubItems: 4,
      maxAudioPlays: 2,
      question: {
        ...emptyQuestion(CLO_1.id),
        id: 'bank-q-1',
        originId: 'bank-q-1',
        persisted: true,
        origin: 'bank',
        title: 'Hội thoại kiểm toán quý 3',
        content: 'Nghe đoạn hội thoại và trả lời các câu hỏi con.',
        sampleAnswer: SAMPLE_MODEL_ANSWER,
        audioObjectKey: 'questions/audio/clip-bank-01.mp3',
        hasAudio: true,
        items: [
          {
            id: 'item-1',
            orderIndex: 1,
            promptText: 'Nguyên nhân chính khiến chi phí tăng là gì?',
            expectedAnswer: 'Do giá nguyên vật liệu nhập khẩu tăng 18%.',
            scoringNotes: 'Nêu đúng nguyên nhân được 50%, có số liệu 100%',
            internalWeight: 1,
          },
          {
            id: 'item-2',
            orderIndex: 2,
            promptText: 'Đề xuất hai biện pháp cắt giảm chi phí.',
            expectedAnswer: 'Đàm phán lại hợp đồng và tối ưu tồn kho.',
            scoringNotes: 'Mỗi biện pháp hợp lý 50%',
            internalWeight: 2,
          },
        ],
      },
    }

    render(
      <PaperQuestionFields
        courseId={COURSE_UUID}
        slot={bankSlot}
        index={0}
        clos={[CLO_1]}
        errors={{}}
        busy={false}
        onChange={vi.fn()}
        onStep={vi.fn()}
        onUploading={vi.fn()}
      />,
    )

    expect(screen.getByText(/Khóa cứng câu hỏi Ngân hàng/i)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Tải tệp âm thanh/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Thay tệp nghe/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Thêm câu con/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Xóa câu con/i })).not.toBeInTheDocument()

    expect(screen.getByLabelText('Câu hỏi con #1')).toBeDisabled()
    expect(screen.getByLabelText('Câu hỏi con #1')).toHaveAttribute('readonly')
    expect(screen.getByLabelText('Đáp án chuẩn câu con #1')).toBeDisabled()
    expect(screen.getByLabelText('Tiêu chí câu con #1')).toBeDisabled()
    expect(screen.getByLabelText('Trọng số câu con #1')).toBeDisabled()

    fireEvent.click(screen.getByRole('button', { name: /Nghe thử âm thanh/i }))
    await waitFor(() => {
      expect(questionService.getQuestionAudioPreviewUrl).toHaveBeenCalledWith(
        'bank-q-1',
        null,
        expect.any(AbortSignal),
      )
    })
    expect(
      screen.getByLabelText('Trình phát nghe thử âm thanh câu hỏi'),
    ).toHaveAttribute('src', 'https://r2-presigned.example/clip-bank-01.mp3?sig=1')
  })

  it('Soạn thủ công câu con bị khóa chặt trong [min..max], quy đổi điểm chính xác theo trọng số và giữ 1 Rubric gốc 10.0', async () => {
    const onChange = vi.fn()
    const twoItems: ExamQuestionItemDraft[] = [
      {
        localId: 'i1',
        orderIndex: 1,
        promptText: 'Ý thứ nhất',
        expectedAnswer: 'Đáp án ý 1',
        scoringNotes: 'Đủ ý chính',
        internalWeight: 1,
      },
      {
        localId: 'i2',
        orderIndex: 2,
        promptText: 'Ý thứ hai',
        expectedAnswer: 'Đáp án ý 2',
        scoringNotes: 'Có ví dụ cụ thể',
        internalWeight: 3,
      },
    ]

    const { rerender } = render(
      <QuestionSubItemsEditor
        items={twoItems}
        minItems={2}
        maxItems={3}
        slotMaxPoints={4}
        onChange={onChange}
      />,
    )

    // Delete disabled at minItems = 2
    expect(screen.getByRole('button', { name: 'Xóa câu con 1' })).toBeDisabled()
    expect(screen.getByText('2–3 câu')).toBeInTheDocument()
    // Realtime scaled points preview: weight 1 & 3 -> 1.00 đ & 3.00 đ out of 4.00 đ
    expect(screen.getByText('→ 1.00 đ')).toBeInTheDocument()
    expect(screen.getByText('→ 3.00 đ')).toBeInTheDocument()
    expect(screen.getByText('Điểm quy đổi')).toBeInTheDocument()
    expect(screen.getByText('4.00 / 4.00 đ')).toBeInTheDocument()
    // Strictly 4 fields per sub-item row, zero per-item timer or rubric inputs
    expect(screen.queryByText(/Thời lượng câu con/i)).not.toBeInTheDocument()

    // Add up to maxItems = 3
    fireEvent.click(screen.getByRole('button', { name: /Thêm câu con \(2\/3\)/i }))
    expect(onChange).toHaveBeenCalledTimes(1)
    const threeItems = onChange.mock.calls[0][0] as ExamQuestionItemDraft[]
    expect(threeItems).toHaveLength(3)

    rerender(
      <QuestionSubItemsEditor
        items={threeItems}
        minItems={2}
        maxItems={3}
        slotMaxPoints={4}
        onChange={onChange}
      />,
    )
    expect(screen.getByRole('button', { name: /Thêm câu con \(3\/3\)/i })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Xóa câu con 1' })).not.toBeDisabled()

    rerender(
      <QuestionSubItemsEditor items={threeItems} minItems={0} maxItems={0} onChange={onChange} />,
    )
    expect(screen.getByRole('button', { name: /Thêm câu con \(3\/0\)/i })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Xóa câu con 1' })).not.toBeDisabled()

    // Validation & untouched seeded sub-items check
    const bp = buildV4Blueprint()
    const simpleBp: ExamBlueprint = {
      id: bp.id,
      name: bp.name,
      totalQuestions: 2,
      durationMinutes: 45,
      easyCount: 0,
      mediumCount: 2,
      hardCount: 0,
      cloIds: [CLO_1.id],
    }
    const slots = initialSlots(simpleBp, [CLO_1], undefined, bp)
    expect(slots[0].question.items).toHaveLength(2)
    expect(touched(slots[0].question)).toBe(false)

    // Missing audio & non-10 rubric blocked by questionErrors
    const badDraft = {
      ...slots[0].question,
      title: 'Ngữ liệu nghe 1',
      content: 'Nghe audio và trả lời 2 câu hỏi con.',
      sampleAnswer: SAMPLE_MODEL_ANSWER,
      items: twoItems,
      rubric: {
        name: 'Rubric gốc',
        description: '',
        totalMaxScore: 10,
        criteria: [
          {
            criterionName: 'Tiêu chí 1',
            description: '',
            maxScore: 4,
            weight: 0.4,
            bloomLevel: 'Apply' as const,
            orderIndex: 1,
          },
          {
            criterionName: 'Tiêu chí 2',
            description: '',
            maxScore: 4,
            weight: 0.4,
            bloomLevel: 'Apply' as const,
            orderIndex: 2,
          },
        ],
      },
    }
    const errs = questionErrors(
      badDraft,
      [CLO_1],
      slots[0].targetCloId,
      slots[0].bloomLevel,
      slotToConstraints(slots[0]),
    )
    expect(errs.audioObjectKey).toMatch(/tệp âm thanh/i)
    expect(errs.rubricTotal).toMatch(/10\.0/)

    // TEXT_WRITING authoringConfigJson minWords > maxWords validation
    const badWritingErrs = questionErrors(
      {
        ...slots[1].question,
        title: 'Viết luận ngắn',
        content: 'Viết bài luận trình bày quan điểm về tự động hóa.',
        sampleAnswer: SAMPLE_MODEL_ANSWER,
        authoringConfigJson: JSON.stringify({ minWords: 400, maxWords: 200 }),
        rubric: {
          ...slots[1].question.rubric,
          name: 'Rubric viết luận',
          criteria: [
            {
              criterionName: 'Bố cục',
              description: '',
              maxScore: 5,
              weight: 0.5,
              bloomLevel: 'Apply',
              orderIndex: 1,
            },
            {
              criterionName: 'Lập luận',
              description: '',
              maxScore: 5,
              weight: 0.5,
              bloomLevel: 'Apply',
              orderIndex: 2,
            },
          ],
        },
      },
      [CLO_1],
      slots[1].targetCloId,
      slots[1].bloomLevel,
      slotToConstraints(slots[1]),
    )
    expect(badWritingErrs.authoringConfig).toMatch(/không được lớn hơn/i)
  })

  it('ExamPaperAuthoringDialog tải audio R2 key, gửi items & authoringConfigJson chuẩn khi lưu bản nháp', async () => {
    const bp = buildV4Blueprint()
    const simpleBp: ExamBlueprint = {
      id: bp.id,
      name: bp.name,
      totalQuestions: 2,
      durationMinutes: 45,
      easyCount: 0,
      mediumCount: 2,
      hardCount: 0,
      cloIds: [CLO_1.id],
    }
    const prep: Pick<ExamPreparation, 'courseId' | 'courseCode' | 'title'> & {
      sessionId?: string | null
    } = {
      courseId: COURSE_UUID,
      courseCode: 'ENW492',
      title: 'Kỳ thi FE ENW492',
      sessionId: 'session-1',
    }

    vi.mocked(examPreparationService.availableQuestions).mockResolvedValue([])
    vi.mocked(questionService.uploadQuestionAudio).mockResolvedValue({
      audioObjectKey: 'questions/audio/enw-clip-01.mp3',
      previewUrl: 'https://r2-presigned.example/enw-clip-01.mp3',
      expiresAt: '2026-12-02T14:00:00Z',
      contentType: 'audio/mpeg',
      sizeBytes: 120_000,
    })
    vi.mocked(examPreparationService.createPaper).mockResolvedValue({
      id: 'paper-new-1',
      assignmentId: null,
      structureId: bp.id,
      courseId: COURSE_UUID,
      sessionId: 'session-1',
      createdBy: '33333333-3333-4333-8333-333333333333',
      setCode: 'ENW-V4-01',
      status: 'DRAFT',
      reviewNotes: null,
      submittedAt: null,
      approvedAt: null,
      handedOverAt: null,
      generatedAt: '2026-12-02T13:00:00Z',
      isActive: true,
      questions: [],
    })
    vi.mocked(examPreparationService.createQuestion)
      .mockResolvedValueOnce({ questionId: 'q-created-1' })
      .mockResolvedValueOnce({ questionId: 'q-created-2' })
    vi.mocked(examPreparationService.savePaper).mockResolvedValue({ id: 'paper-new-1' })

    const onSaved = vi.fn()
    const onClose = vi.fn()

    render(
      <ExamPaperAuthoringDialog
        preparation={prep}
        assignment={null}
        blueprint={simpleBp}
        officialBlueprint={bp}
        questionTypes={[QT_STIMULUS, QT_WRITING]}
        clos={[CLO_1]}
        onClose={onClose}
        onSaved={onSaved}
      />,
    )

    expect(screen.getByLabelText('Mã bộ đề nội bộ')).toHaveTextContent(
      'Hệ thống cấp mã khi lưu bản nháp',
    )
    expect(screen.queryByRole('textbox', { name: 'Mã đề' })).not.toBeInTheDocument()

    // Slot 1: STIMULUS_MULTI_ORAL with Audio + 2 sub-items
    fireEvent.change(screen.getByPlaceholderText('Tên ngắn gọn giúp nhận diện câu hỏi'), {
      target: { value: 'Bài nghe hội thoại sản phẩm' },
    })
    fireEvent.change(
      screen.getByPlaceholderText('Viết đầy đủ yêu cầu mà sinh viên cần trình bày...'),
      { target: { value: 'Nghe đoạn audio sản phẩm mới và trả lời 2 câu hỏi.' } },
    )
    const audioFile = new File(['fake-audio'], 'clip.mp3', { type: 'audio/mpeg' })
    fireEvent.change(screen.getByLabelText('Chọn tệp âm thanh bài nghe'), {
      target: { files: [audioFile] },
    })
    await waitFor(() => {
      expect(questionService.uploadQuestionAudio).toHaveBeenCalledWith(audioFile, COURSE_UUID)
    })

    fireEvent.change(screen.getByLabelText('Câu hỏi con #1'), {
      target: { value: 'Sản phẩm ra mắt khi nào?' },
    })
    fireEvent.change(screen.getByLabelText('Đáp án chuẩn câu con #1'), {
      target: { value: 'Quý 4 năm 2026.' },
    })
    fireEvent.change(screen.getByLabelText('Câu hỏi con #2'), {
      target: { value: 'Nhóm khách hàng mục tiêu là ai?' },
    })
    fireEvent.change(screen.getByLabelText('Đáp án chuẩn câu con #2'), {
      target: { value: 'Doanh nghiệp vừa và nhỏ.' },
    })
    fireEvent.change(screen.getByLabelText('Đáp án mẫu'), {
      target: { value: SAMPLE_MODEL_ANSWER },
    })

    // Step 2 rubric for Slot 1
    fireEvent.click(screen.getByRole('button', { name: /^Barem$/i }))
    fireEvent.change(screen.getByPlaceholderText('Ví dụ: Rubric đánh giá kiến trúc'), {
      target: { value: 'Rubric Nghe v4' },
    })
    const critInputs = screen.getAllByPlaceholderText('Tên tiêu chí đánh giá')
    fireEvent.change(critInputs[0], { target: { value: 'Nội dung chính xác' } })
    fireEvent.change(critInputs[1], { target: { value: 'Phản xạ & diễn đạt' } })

    // Switch to Slot 2: TEXT_WRITING
    fireEvent.click(screen.getByRole('tab', { name: /Câu 2/i }))
    fireEvent.change(screen.getByPlaceholderText('Tên ngắn gọn giúp nhận diện câu hỏi'), {
      target: { value: 'Bài viết luận ngắn' },
    })
    fireEvent.change(
      screen.getByPlaceholderText('Viết đầy đủ yêu cầu mà sinh viên cần trình bày...'),
      { target: { value: 'Viết đoạn văn nghị luận 150-300 từ.' } },
    )
    fireEvent.change(screen.getByLabelText('Số từ tối thiểu'), { target: { value: '150' } })
    fireEvent.change(screen.getByLabelText('Số từ tối đa'), { target: { value: '300' } })
    fireEvent.change(screen.getByLabelText('Đáp án mẫu'), {
      target: { value: SAMPLE_MODEL_ANSWER },
    })
    fireEvent.click(screen.getByRole('button', { name: /^Barem$/i }))
    fireEvent.change(screen.getByPlaceholderText('Ví dụ: Rubric đánh giá kiến trúc'), {
      target: { value: 'Rubric Viết luận' },
    })
    const writeCritInputs = screen.getAllByPlaceholderText('Tên tiêu chí đánh giá')
    fireEvent.change(writeCritInputs[0], { target: { value: 'Ý tưởng & lập luận' } })
    fireEvent.change(writeCritInputs[1], { target: { value: 'Ngữ pháp & từ vựng' } })

    fireEvent.click(screen.getByRole('button', { name: /Lưu bản nháp/i }))

    await waitFor(() => {
      expect(examPreparationService.savePaper).toHaveBeenCalledTimes(1)
    })

    expect(examPreparationService.createQuestion).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        audioObjectKey: 'questions/audio/enw-clip-01.mp3',
        items: [
          expect.objectContaining({
            orderIndex: 1,
            promptText: 'Sản phẩm ra mắt khi nào?',
            expectedAnswer: 'Quý 4 năm 2026.',
            internalWeight: 1,
          }),
          expect.objectContaining({
            orderIndex: 2,
            promptText: 'Nhóm khách hàng mục tiêu là ai?',
            expectedAnswer: 'Doanh nghiệp vừa và nhỏ.',
            internalWeight: 1,
          }),
        ],
      }),
    )
    expect(examPreparationService.createQuestion).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        authoringConfigJson: JSON.stringify({ minWords: 150, maxWords: 300 }),
      }),
    )
    expect(examPreparationService.createPaper).toHaveBeenCalledWith(
      expect.objectContaining({ setCode: '' }),
    )
    expect(onSaved).toHaveBeenCalledTimes(1)
  })

  function multiItemEvidence(): AuditEvidenceItem {
    return {
      ticketId: 'ticket-v4-1',
      studentCode: 'SE190001',
      fullName: 'Nguyễn Minh Khôi',
      seatNumber: 5,
      status: 'AI_GRADED',
      audioR2Url: 'https://r2.example/item1.webm',
      audioHashSha256: 'hash-item-1',
      transcriptWhisper: 'Do giá nhập khẩu tăng 18%.',
      aiScore: 7.5,
      confidenceScore: 0.65,
      isSuspicious: true,
      suspiciousReason: 'Cần đối chiếu điểm câu con',
      cotTrace: 'AI phân tích ý 1.',
      finalScore: null,
      isLocked: false,
      ticketTotalAiScore: 7.8,
      ticketTotalFinalScore: null,
      mainSubmissions: [
        {
          submissionId: 'sub-item-1',
          examQuestionId: 'eq-stimulus',
          orderIndex: 1,
          questionTitle: 'Ngữ liệu báo cáo tài chính',
          questionContent: 'Nghe báo cáo tài chính quý 3.',
          questionImageUrl: null,
          questionImageDescription: null,
          audioR2Url: 'https://r2.example/item1.webm',
          audioHashSha256: 'hash-item-1',
          transcriptWhisper: 'Do giá nhập khẩu tăng 18%.',
          timestampsWhisper: null,
          aiScore: 7.5,
          confidenceScore: 0.65,
          isSuspicious: true,
          suspiciousReason: 'Độ tin cậy thấp',
          finalScore: null,
          cotTrace: 'AI phân tích chi tiết cho Ý 1.',
          sectionId: 'sec-1',
          sectionOrderIndex: 1,
          sectionTitle: 'Phần Nghe',
          questionTypeName: 'Bài nghe nhiều câu con',
          maxPoints: 6,
          weightedAiScore: 1.13,
          weightedFinalScore: null,
          archetypeCode: 'STIMULUS_MULTI_ORAL',
          gradingMode: 'TRANSCRIPT_RUBRIC',
          questionItemId: 'item-uuid-1',
          questionItemOrderIndex: 1,
          questionItemPrompt: 'Nguyên nhân chính khiến chi phí tăng là gì?',
          questionItemWeight: 1,
          questionItemExpectedAnswer: 'Giá nguyên vật liệu nhập khẩu tăng 18%.',
          questionItemScoringNotes: 'Nêu đúng nguyên nhân 50%, có số liệu 100%',
          writtenAnswerText: null,
        },
        {
          submissionId: 'sub-item-2',
          examQuestionId: 'eq-stimulus',
          orderIndex: 1,
          questionTitle: 'Ngữ liệu báo cáo tài chính',
          questionContent: 'Nghe báo cáo tài chính quý 3.',
          questionImageUrl: null,
          questionImageDescription: null,
          audioR2Url: 'https://r2.example/item2.webm',
          audioHashSha256: 'hash-item-2',
          transcriptWhisper: 'Đàm phán hợp đồng và tối ưu tồn kho.',
          timestampsWhisper: null,
          aiScore: 8.5,
          confidenceScore: 0.9,
          isSuspicious: false,
          suspiciousReason: null,
          finalScore: null,
          cotTrace: 'AI phân tích chi tiết cho Ý 2.',
          sectionId: 'sec-1',
          sectionOrderIndex: 1,
          sectionTitle: 'Phần Nghe',
          questionTypeName: 'Bài nghe nhiều câu con',
          maxPoints: 6,
          weightedAiScore: 3.83,
          weightedFinalScore: null,
          archetypeCode: 'STIMULUS_MULTI_ORAL',
          gradingMode: 'TRANSCRIPT_RUBRIC',
          questionItemId: 'item-uuid-2',
          questionItemOrderIndex: 2,
          questionItemPrompt: 'Đề xuất hai biện pháp cắt giảm chi phí.',
          questionItemWeight: 3,
          questionItemExpectedAnswer: 'Đàm phán lại hợp đồng và tối ưu tồn kho.',
          questionItemScoringNotes: 'Mỗi biện pháp đúng 50%',
          writtenAnswerText: null,
        },
        {
          submissionId: 'sub-writing-3',
          examQuestionId: 'eq-writing',
          orderIndex: 2,
          questionTitle: 'Bài viết luận ngắn',
          questionContent: 'Trình bày tác động của AI trong kiểm thử phần mềm.',
          questionImageUrl: null,
          questionImageDescription: null,
          audioR2Url: null,
          audioHashSha256: null,
          transcriptWhisper: null,
          timestampsWhisper: null,
          aiScore: 8.0,
          confidenceScore: 0.92,
          isSuspicious: false,
          suspiciousReason: null,
          finalScore: null,
          cotTrace: 'Bài viết lập luận rõ ràng, đủ ví dụ.',
          sectionId: 'sec-2',
          sectionOrderIndex: 2,
          sectionTitle: 'Phần Viết luận',
          questionTypeName: 'Viết luận ngắn',
          maxPoints: 4,
          weightedAiScore: 3.2,
          weightedFinalScore: null,
          archetypeCode: 'TEXT_WRITING',
          gradingMode: 'TEXT_RUBRIC',
          questionItemId: null,
          questionItemOrderIndex: null,
          questionItemPrompt: null,
          questionItemWeight: null,
          questionItemExpectedAnswer: null,
          questionItemScoringNotes: null,
          writtenAnswerText: 'Trí tuệ nhân tạo giúp tăng tốc kiểm thử hồi quy và giảm lỗi.',
          criterionDetails: [
            {
              criterionId: 'crit-w1',
              criterionName: 'Lập luận & cấu trúc',
              maxScore: 10,
              aiScore: 8,
              auditedScore: null,
              comment: 'Mạch lạc',
            },
          ],
        },
      ],
    }
  }

  it('cảnh báo khi còn từ cần kiểm tra và cho phép quay lại duyệt đúng từ đó', async () => {
    const evidence = multiItemEvidence()
    evidence.status = 'AUDITED'
    evidence.isManuallyReviewed = true
    evidence.mainSubmissions = evidence.mainSubmissions!.slice(0, 2).map((item, index) => ({
      ...item,
      archetypeCode: 'ORAL_CLOZE_READ_ALOUD',
      questionItemPrompt: index ? 'weather' : 'nature',
      requiresPronunciationReview: index === 1,
    }))
    vi.mocked(officialExamService.getAuditEvidence).mockResolvedValue([evidence])
    render(
      <MemoryRouter initialEntries={['/lecturer/audit-evidence?shiftId=shift-v4']}>
        <Routes>
          <Route path="/lecturer/audit-evidence" element={<AuditEvidencePage />} />
        </Routes>
      </MemoryRouter>,
    )
    fireEvent.click(await screen.findByRole('tab', { name: /Câu 1 · Ý 2/i }))
    expect(screen.queryByText(/Cần duyệt phát âm/)).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Lưu xác nhận hậu kiểm' }))
    const warning = within(await screen.findByRole('alertdialog'))
    expect(warning.getByRole('heading').textContent).toMatch(/cần xác nhận/)
    expect(warning.getByRole('button', { name: 'Lưu xác nhận hậu kiểm' })).toBeEnabled()
    fireEvent.click(warning.getByRole('button', { name: 'Kiểm tra lại' }))
    expect(officialExamService.lockTicket).not.toHaveBeenCalled()
    expect(officialExamService.confirmTicketAudit).not.toHaveBeenCalled()
    const reason = 'Đã nghe và xác nhận phát âm từ weather.'
    fireEvent.change(screen.getByLabelText(/Lý do điều chỉnh/i), { target: { value: reason } })
    fireEvent.click(screen.getByRole('button', { name: /Lưu điểm hậu kiểm/i }))
    await waitFor(() => expect(officialExamService.overrideScore).toHaveBeenCalledWith(evidence.ticketId, {
      submissionId: 'sub-item-2',
      auditedScore: 8.5,
      overrideReason: reason,
    }))
  })

  it('AuditEvidencePage & AppealRegradeEvidenceDrawer hiển thị câu con (Câu X · Ý Y), đáp án chuẩn, scoringNotes và TEXT_WRITING không mount WaveformPlayer', async () => {
    const evidenceItem = multiItemEvidence()

    vi.mocked(officialExamService.getAuditEvidence).mockResolvedValue([evidenceItem])
    vi.mocked(officialExamService.overrideScore).mockResolvedValue({
      auditId: 'audit-v4-1',
      ticketId: 'ticket-v4-1',
      lecturerId: '33333333-3333-4333-8333-333333333333',
      originalAiScore: 8,
      auditedScore: 8,
      overrideReason: 'Bài viết đủ ý và phân tích ví dụ thuyết phục.',
      ticketStatus: 'AUDITED',
      isLocked: false,
      auditedAt: '2026-12-02T13:00:00Z',
    })

    render(
      <MemoryRouter initialEntries={['/lecturer/audit-evidence?shiftId=shift-v4']}>
        <Routes>
          <Route path="/lecturer/audit-evidence" element={<AuditEvidencePage />} />
        </Routes>
      </MemoryRouter>,
    )

    await waitFor(() => {
      expect(screen.getByRole('tab', { name: /Câu 1 · Ý 1/i })).toBeInTheDocument()
    })

    // Sub-item 1 tab & reference card + scaled maxPoints (6 * 1/4 = 1.50đ)
    expect(screen.getByRole('tab', { name: /Câu 1 · Ý 1.*1\.50đ/i })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: /Câu 1 · Ý 2.*4\.50đ/i })).toBeInTheDocument()
    expect(
      screen.getByText('Nguyên nhân chính khiến chi phí tăng là gì?'),
    ).toBeInTheDocument()
    expect(screen.getByText('Giá nguyên vật liệu nhập khẩu tăng 18%.')).toBeInTheDocument()
    expect(screen.getByText('Nêu đúng nguyên nhân 50%, có số liệu 100%')).toBeInTheDocument()
    expect(screen.getByTestId('mock-waveform-player')).toHaveAttribute(
      'data-submission-id',
      'sub-item-1',
    )

    // Switch to Sub-item 2 -> dedicated WaveformPlayer & sub-item 2 override submissionId
    fireEvent.click(screen.getByRole('tab', { name: /Câu 1 · Ý 2/i }))
    expect(screen.getByTestId('mock-waveform-player')).toHaveAttribute(
      'data-submission-id',
      'sub-item-2',
    )
    expect(screen.getByText('Đàm phán lại hợp đồng và tối ưu tồn kho.')).toBeInTheDocument()
    expect(screen.getByText('Mỗi biện pháp đúng 50%')).toBeInTheDocument()

    // Switch to Câu 2 (TEXT_WRITING) -> ZERO WaveformPlayer, shows Bài viết + word count
    fireEvent.click(screen.getByRole('tab', { name: /Câu 2/i }))
    expect(screen.queryByTestId('mock-waveform-player')).not.toBeInTheDocument()
    expect(screen.getByText('Câu trả lời')).toBeInTheDocument()
    expect(
      screen.getByText('Trí tuệ nhân tạo giúp tăng tốc kiểm thử hồi quy và giảm lỗi.'),
    ).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Câu trả lời (14 từ)' })).toBeVisible()
    expect(screen.queryByText(/Chưa có nội dung chuyển từ giọng nói/i)).not.toBeInTheDocument()

    // Override score on TEXT_WRITING forwards exact submissionId = 'sub-writing-3'
    fireEvent.change(screen.getByLabelText(/Lý do điều chỉnh/i), {
      target: { value: 'Bài viết đủ ý và phân tích ví dụ thuyết phục.' },
    })
    fireEvent.click(screen.getByRole('button', { name: /Lưu điểm hậu kiểm/i }))
    await waitFor(() => {
      expect(officialExamService.overrideScore).toHaveBeenCalledWith('ticket-v4-1', {
        submissionId: 'sub-writing-3',
        auditedScore: 8,
        overrideReason: 'Bài viết đủ ý và phân tích ví dụ thuyết phục.',
      })
    })

    // Also verify AppealRegradeEvidenceDrawer renders sub-items & TEXT_WRITING cleanly
    vi.mocked(appealsService.getEvidence).mockResolvedValue(evidenceItem)
    const { container } = render(
      <AppealRegradeEvidenceDrawer
        appealId="appeal-v4-1"
        targetSubmissionId="sub-writing-3"
        initialEvidence={evidenceItem}
        open
        onClose={vi.fn()}
      />,
    )
    const drawer = within(container.querySelector('[role="dialog"]') as HTMLElement)
    expect(drawer.getByText('Bài viết của thí sinh')).toBeInTheDocument()
    expect(drawer.queryByTestId('mock-waveform-player')).not.toBeInTheDocument()
    fireEvent.click(drawer.getByRole('tab', { name: /Câu 1 · Ý 1/i }))
    expect(drawer.getByTestId('mock-waveform-player')).toHaveAttribute(
      'data-submission-id',
      'sub-item-1',
    )
    expect(drawer.getByText('Đáp án chuẩn').parentElement).toHaveTextContent('Giá nguyên vật liệu nhập khẩu tăng 18%.')
  })

  it('EditQuestionDraftDialog nạp và cập nhật audioObjectKey + items cho câu STIMULUS_MULTI_ORAL', async () => {
    vi.mocked(courseCloService.list).mockResolvedValue([CLO_1])
    vi.mocked(courseQuestionTypeService.list).mockResolvedValue([QT_STIMULUS, QT_WRITING])
    vi.mocked(questionService.updateDraft).mockResolvedValue({ questionId: 'draft-v4-1' })

    const draftQuestion: QuestionDetail = {
      id: 'draft-v4-1',
      courseId: COURSE_UUID,
      courseCode: 'ENW492',
      rubricId: 'rubric-1',
      title: 'Ngữ liệu nghe nháp',
      content: 'Nghe hội thoại và trả lời câu hỏi con.',
      cloId: CLO_1.id,
      cloCode: CLO_1.cloCode,
      questionTypeId: QT_STIMULUS.id,
      questionTypeName: QT_STIMULUS.name,
      archetypeCode: 'STIMULUS_MULTI_ORAL',
      audioObjectKey: 'questions/audio/existing.mp3',
      hasAudio: true,
      items: createEmptySubItems(1).map((item) => ({
        id: 'existing-item-1',
        orderIndex: item.orderIndex,
        promptText: 'Câu hỏi con ban đầu',
        expectedAnswer: 'Đáp án chuẩn ban đầu',
        scoringNotes: 'Đủ ý chính',
        internalWeight: 2,
        promptTtsAudioKey: null,
      })),
      usageScope: 'exam',
      sampleAnswer: SAMPLE_MODEL_ANSWER,
      keyPoints: ['Ý 1'],
      difficulty: 'medium',
      bloomLevel: 'Apply',
      source: 'manual',
      approvalStatus: 'DRAFT',
      submittedBy: 'gv-1',
      submittedByName: 'GV',
      approvedBy: null,
      approvedByName: null,
      reviewNotes: null,
      isActive: true,
      createdAt: '2026-10-01T00:00:00Z',
      rubric: {
        id: 'rubric-1',
        name: 'Rubric chuẩn',
        description: null,
        totalMaxScore: 10,
        criteria: [
          {
            id: 'c1',
            criterionName: 'Tiêu chí 1',
            description: 'Đúng nội dung',
            maxScore: 5,
            weight: 0.5,
            bloomLevel: 'Apply',
            orderIndex: 1,
          },
          {
            id: 'c2',
            criterionName: 'Tiêu chí 2',
            description: 'Mạch lạc',
            maxScore: 5,
            weight: 0.5,
            bloomLevel: 'Apply',
            orderIndex: 2,
          },
        ],
      },
    }

    const onSaved = vi.fn()
    render(
      <EditQuestionDraftDialog
        open
        question={draftQuestion}
        onClose={vi.fn()}
        onSaved={onSaved}
      />,
    )

    await waitFor(() => {
      expect(screen.getByLabelText('Câu hỏi con #1')).toHaveValue('Câu hỏi con ban đầu')
    })

    fireEvent.change(screen.getByLabelText('Câu hỏi con #1'), {
      target: { value: 'Câu hỏi con đã chỉnh sửa' },
    })

    fireEvent.click(screen.getByRole('button', { name: /Lưu bản nháp/i }))

    await waitFor(() => {
      expect(questionService.updateDraft).toHaveBeenCalledWith(
        'draft-v4-1',
        expect.objectContaining({
          audioObjectKey: 'questions/audio/existing.mp3',
          items: [
            expect.objectContaining({
              orderIndex: 1,
              promptText: 'Câu hỏi con đã chỉnh sửa',
              expectedAnswer: 'Đáp án chuẩn ban đầu',
              scoringNotes: 'Đủ ý chính',
              internalWeight: 2,
            }),
          ],
        }),
      )
    })
    expect(onSaved).toHaveBeenCalledWith('draft-v4-1')
  })

  it('Red-Team #1: QuestionAudioStimulusField chặn URL preview javascript:/data:/file:// và protocol-relative không an toàn', async () => {
    const onChange = vi.fn()
    vi.mocked(questionService.getQuestionAudioPreviewUrl)
      .mockResolvedValueOnce({
        audioObjectKey: 'questions/audio/clip-xss.mp3',
        downloadUrl: 'javascript:alert(1)',
        expiresAt: '2026-12-02T14:00:00Z',
      })
      .mockResolvedValueOnce({
        audioObjectKey: 'questions/audio/clip-xss.mp3',
        downloadUrl: 'data:audio/mpeg;base64,SUQzAw==',
        expiresAt: '2026-12-02T14:00:00Z',
      })

    const { rerender } = render(
      <QuestionAudioStimulusField
        courseId={COURSE_UUID}
        questionId="q-audio-xss"
        audioObjectKey="questions/audio/clip-xss.mp3"
        initialPreviewUrl="//evil.example/payload.mp3"
        onChange={onChange}
      />,
    )

    // Unsafe initialPreviewUrl is stripped and surfaces Vietnamese error
    expect(
      screen.queryByLabelText('Trình phát nghe thử âm thanh câu hỏi'),
    ).not.toBeInTheDocument()
    expect(
      screen.getByText('Liên kết nghe thử âm thanh không hợp lệ hoặc không an toàn.'),
    ).toBeInTheDocument()

    // Unsafe javascript: URL returned by preview API is blocked
    rerender(
      <QuestionAudioStimulusField
        courseId={COURSE_UUID}
        questionId="q-audio-xss"
        audioObjectKey="questions/audio/clip-xss.mp3"
        onChange={onChange}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: /Nghe thử âm thanh/i }))
    await waitFor(() => {
      expect(questionService.getQuestionAudioPreviewUrl).toHaveBeenCalledTimes(1)
    })
    expect(
      screen.queryByLabelText('Trình phát nghe thử âm thanh câu hỏi'),
    ).not.toBeInTheDocument()
    expect(
      screen.getByText('Liên kết nghe thử âm thanh không hợp lệ hoặc không an toàn.'),
    ).toBeInTheDocument()

    // Unsafe data: URL returned by preview API is also blocked
    fireEvent.click(screen.getByRole('button', { name: /Nghe thử âm thanh/i }))
    await waitFor(() => {
      expect(questionService.getQuestionAudioPreviewUrl).toHaveBeenCalledTimes(2)
    })
    expect(
      screen.queryByLabelText('Trình phát nghe thử âm thanh câu hỏi'),
    ).not.toBeInTheDocument()
    expect(
      screen.getByText('Liên kết nghe thử âm thanh không hợp lệ hoặc không an toàn.'),
    ).toBeInTheDocument()

    // Unsafe previewUrl from uploadQuestionAudio never reaches <audio> or onChange.previewUrl
    vi.mocked(questionService.uploadQuestionAudio).mockResolvedValueOnce({
      audioObjectKey: 'questions/audio/uploaded-safe-key.mp3',
      previewUrl: 'file:///C:/Windows/System32/drivers/etc/hosts',
      expiresAt: '2026-12-02T14:00:00Z',
      contentType: 'audio/mpeg',
      sizeBytes: 1024,
    })
    const file = new File(['audio-bytes'], 'clip.mp3', { type: 'audio/mpeg' })
    fireEvent.change(screen.getByLabelText('Chọn tệp âm thanh bài nghe'), {
      target: { files: [file] },
    })
    await waitFor(() => {
      expect(onChange).toHaveBeenCalledWith({
        audioObjectKey: 'questions/audio/uploaded-safe-key.mp3',
        previewUrl: null,
      })
    })
    expect(
      screen.queryByLabelText('Trình phát nghe thử âm thanh câu hỏi'),
    ).not.toBeInTheDocument()
  })

  it('Red-Team #3/#4/#2: PaperQuestionFields ẩn chip Giữ ngữ liệu trên ORAL_STANDARD, hiện Ẩn ngữ liệu khi trả lời, lọc input minWords/maxWords và khóa cứng update() khi readOnly', () => {
    const onChange = vi.fn()
    const standardSlot: QuestionSlot = {
      difficulty: 'medium',
      step: 1,
      archetypeCode: 'ORAL_STANDARD',
      keepStimulusVisible: true,
      targetCloId: CLO_1.id,
      targetCloCode: CLO_1.cloCode,
      question: emptyQuestion(CLO_1.id),
    }

    const { rerender } = render(
      <PaperQuestionFields
        courseId={COURSE_UUID}
        slot={standardSlot}
        index={0}
        clos={[CLO_1]}
        errors={{}}
        busy={false}
        onChange={onChange}
        onStep={vi.fn()}
        onUploading={vi.fn()}
      />,
    )

    // SE ORAL_STANDARD never shows stimulus-visibility noise chips
    expect(screen.queryByText('Giữ ngữ liệu')).not.toBeInTheDocument()
    expect(screen.queryByText('Ẩn ngữ liệu khi trả lời')).not.toBeInTheDocument()

    // STIMULUS_MULTI_ORAL with keepStimulusVisible = false shows warning chip
    const hiddenStimulusSlot: QuestionSlot = {
      ...standardSlot,
      archetypeCode: 'STIMULUS_MULTI_ORAL',
      keepStimulusVisible: false,
      minSubItems: 1,
      maxSubItems: 3,
    }
    rerender(
      <PaperQuestionFields
        courseId={COURSE_UUID}
        slot={hiddenStimulusSlot}
        index={0}
        clos={[CLO_1]}
        errors={{}}
        busy={false}
        onChange={onChange}
        onStep={vi.fn()}
        onUploading={vi.fn()}
      />,
    )
    expect(screen.getByText('Ẩn ngữ liệu khi trả lời')).toBeInTheDocument()
    expect(screen.queryByText('Giữ ngữ liệu')).not.toBeInTheDocument()

    // STIMULUS_MULTI_ORAL with prepSeconds > 0 & keepStimulusVisible = true shows Giữ ngữ liệu
    rerender(
      <PaperQuestionFields
        courseId={COURSE_UUID}
        slot={{ ...hiddenStimulusSlot, keepStimulusVisible: true }}
        index={0}
        clos={[CLO_1]}
        errors={{}}
        busy={false}
        onChange={onChange}
        onStep={vi.fn()}
        onUploading={vi.fn()}
      />,
    )
    expect(screen.queryByText('Giữ ngữ liệu')).not.toBeInTheDocument()
    expect(screen.queryByText('Ẩn ngữ liệu khi trả lời')).not.toBeInTheDocument()

    // TEXT_WRITING minWords/maxWords rejects negative, decimal, scientific notation and keeps JSON synced
    const writingSlot: QuestionSlot = {
      difficulty: 'medium',
      step: 1,
      archetypeCode: 'TEXT_WRITING',
      gradingMode: 'TEXT_RUBRIC',
      targetCloId: CLO_1.id,
      targetCloCode: CLO_1.cloCode,
      question: {
        ...emptyQuestion(CLO_1.id),
        authoringConfigJson: JSON.stringify({ minWords: 150, maxWords: 300 }),
      },
    }
    onChange.mockClear()
    rerender(
      <PaperQuestionFields
        courseId={COURSE_UUID}
        slot={writingSlot}
        index={0}
        clos={[CLO_1]}
        errors={{}}
        busy={false}
        onChange={onChange}
        onStep={vi.fn()}
        onUploading={vi.fn()}
      />,
    )
    const minInput = screen.getByLabelText('Số từ tối thiểu')
    const maxInput = screen.getByLabelText('Số từ tối đa')
    expect(minInput).toHaveValue('150')
    expect(maxInput).toHaveValue('300')

    fireEvent.change(minInput, { target: { value: '-10' } })
    fireEvent.change(minInput, { target: { value: '12.5' } })
    fireEvent.change(minInput, { target: { value: '1e3' } })
    fireEvent.change(maxInput, { target: { value: '+400' } })
    expect(onChange).not.toHaveBeenCalled()

    fireEvent.change(minInput, { target: { value: '200' } })
    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({
        authoringConfigJson: JSON.stringify({ minWords: 200, maxWords: 300 }),
      }),
    )

    // Defense-in-depth readOnly blocks all programmatic update() calls
    onChange.mockClear()
    rerender(
      <PaperQuestionFields
        courseId={COURSE_UUID}
        slot={{
          ...writingSlot,
          question: {
            ...writingSlot.question,
            id: 'bank-write-1',
            originId: 'bank-write-1',
            origin: 'bank',
            title: 'Đề ngân hàng viết luận',
          },
        }}
        index={0}
        clos={[CLO_1]}
        errors={{}}
        busy={false}
        onChange={onChange}
        onStep={vi.fn()}
        onUploading={vi.fn()}
      />,
    )
    fireEvent.change(screen.getByPlaceholderText('Tên ngắn gọn giúp nhận diện câu hỏi'), {
      target: { value: 'Cố tình ghi đè tiêu đề' },
    })
    fireEvent.change(screen.getByLabelText('Số từ tối thiểu'), {
      target: { value: '999' },
    })
    expect(onChange).not.toHaveBeenCalled()
  })

  it('Live E2E Regression: PaperBankDialog và questionErrors/paperReady cho phép câu Ngân hàng chưa gắn CLO (cloId=null) vào vị trí CLO mở, nhưng vẫn khóa khi vị trí ghim CLO', async () => {
    const openSlot: QuestionSlot = {
      difficulty: 'hard',
      question: emptyQuestion(''),
      step: 1,
      structureSlotId: 'slot-open-clo',
      questionTypeId: QT_STIMULUS.id,
      questionTypeName: QT_STIMULUS.name,
      archetypeCode: 'STIMULUS_MULTI_ORAL',
      targetCloId: null,
      targetCloCode: null,
      bloomLevel: 'Analyze',
      maxPoints: 5,
      minSubItems: 2,
      maxSubItems: 5,
      maxAudioPlays: 2,
    }
    const pinnedSlot: QuestionSlot = {
      ...openSlot,
      structureSlotId: 'slot-pinned-clo',
      targetCloId: CLO_1.id,
      targetCloCode: CLO_1.cloCode,
    }
    const blueprint: ExamBlueprint = {
      id: 'bp-open-clo',
      name: 'Blueprint CLO mở',
      totalQuestions: 1,
      durationMinutes: 12,
      easyCount: 0,
      mediumCount: 0,
      hardCount: 1,
      cloIds: [],
    }
    const bankItemNoClo: QuestionSummary = {
      id: 'q-bank-no-clo',
      courseId: COURSE_UUID,
      courseCode: 'PRN231',
      title: 'Case Study tải cao không ghim CLO',
      difficulty: 'hard',
      bloomLevel: 'Analyze',
      source: 'manual',
      approvalStatus: 'APPROVED',
      submittedBy: 'gv-1',
      approvedBy: 'tbm-1',
      createdAt: '2026-10-01T00:00:00Z',
      totalRubricScore: 10,
      isActive: true,
      cloId: null,
      cloCode: null,
      questionTypeId: QT_STIMULUS.id,
      questionTypeName: QT_STIMULUS.name,
      archetypeCode: 'STIMULUS_MULTI_ORAL',
      audioObjectKey: 'exam-media/questions/course/0401.mp3',
      hasAudio: true,
      itemCount: 3,
      bankCurationStatus: 'BANK_READY',
    }
    const bankDetailNoClo: QuestionDetail = {
      id: 'q-bank-no-clo',
      courseId: COURSE_UUID,
      courseCode: 'PRN231',
      rubricId: 'rub-no-clo',
      title: 'Case Study tải cao không ghim CLO',
      content: 'Nghe đoạn audio và trả lời 3 câu hỏi phân tích tải cao.',
      sampleAnswer: SAMPLE_MODEL_ANSWER,
      keyPoints: ['Queue'],
      difficulty: 'hard',
      bloomLevel: 'Analyze',
      source: 'manual',
      approvalStatus: 'APPROVED',
      submittedBy: 'gv-1',
      submittedByName: 'GV',
      approvedBy: 'tbm-1',
      approvedByName: 'TBM',
      reviewNotes: null,
      isActive: true,
      createdAt: '2026-10-01T00:00:00Z',
      cloId: null,
      cloCode: null,
      questionTypeId: QT_STIMULUS.id,
      questionTypeName: QT_STIMULUS.name,
      archetypeCode: 'STIMULUS_MULTI_ORAL',
      audioObjectKey: 'exam-media/questions/course/0401.mp3',
      hasAudio: true,
      itemCount: 3,
      items: [
        {
          id: 'it-1',
          orderIndex: 1,
          promptText: 'Ý 1',
          expectedAnswer: 'Đáp án 1',
          scoringNotes: 'Ghi chú 1',
          internalWeight: 1,
          promptTtsAudioKey: null,
        },
        {
          id: 'it-2',
          orderIndex: 2,
          promptText: 'Ý 2',
          expectedAnswer: 'Đáp án 2',
          scoringNotes: 'Ghi chú 2',
          internalWeight: 1,
          promptTtsAudioKey: null,
        },
        {
          id: 'it-3',
          orderIndex: 3,
          promptText: 'Ý 3',
          expectedAnswer: 'Đáp án 3',
          scoringNotes: 'Ghi chú 3',
          internalWeight: 1,
          promptTtsAudioKey: null,
        },
      ],
      rubric: {
        id: 'rub-no-clo',
        name: 'Rubric chuẩn',
        description: null,
        totalMaxScore: 10,
        criteria: [
          {
            id: 'rc-1',
            criterionName: 'Phân tích',
            description: 'Chính xác',
            maxScore: 5,
            weight: 0.5,
            bloomLevel: 'Analyze',
            orderIndex: 1,
          },
          {
            id: 'rc-2',
            criterionName: 'Giải pháp',
            description: 'Khả thi',
            maxScore: 5,
            weight: 0.5,
            bloomLevel: 'Analyze',
            orderIndex: 2,
          },
        ],
      },
    }
    const availableRows: AvailablePaperQuestion[] = [
      {
        questionId: 'q-bank-no-clo',
        sourceQuestionId: 'q-bank-no-clo',
        usedCount: 0,
        maxUses: 2,
        remainingUses: 2,
        canSelect: true,
        disabledReason: null,
        questionTypeId: QT_STIMULUS.id,
        questionTypeName: QT_STIMULUS.name,
        archetypeCode: 'STIMULUS_MULTI_ORAL',
        hasAudio: true,
        audioObjectKey: 'exam-media/questions/course/0401.mp3',
        itemCount: 3,
      },
    ]

    vi.mocked(questionService.getQuestions).mockResolvedValue({
      items: [bankItemNoClo],
      totalCount: 1,
      pageNumber: 1,
      pageSize: 100,
      totalPages: 1,
    })
    vi.mocked(examPreparationService.availableQuestions).mockResolvedValue(availableRows)
    vi.mocked(questionService.getQuestionById).mockResolvedValue(bankDetailNoClo)

    const onApply = vi.fn()
    const { unmount } = render(
      <PaperBankDialog
        courseId={COURSE_UUID}
        blueprint={blueprint}
        clos={[CLO_1]}
        slots={[openSlot]}
        activeSlot={openSlot}
        questionTypes={[QT_STIMULUS]}
        onClose={vi.fn()}
        onApply={onApply}
      />,
    )

    const checkbox = await screen.findByLabelText('Chọn Case Study tải cao không ghim CLO')
    expect(checkbox).not.toBeDisabled()
    fireEvent.click(checkbox)
    fireEvent.click(screen.getByRole('button', { name: /Đưa vào đề/i }))

    await waitFor(() => {
      expect(onApply).toHaveBeenCalledTimes(1)
    })
    unmount()

    // When all slots pin CLO_1, a cloId=null bank question MUST still be disabled
    render(
      <PaperBankDialog
        courseId={COURSE_UUID}
        blueprint={blueprint}
        clos={[CLO_1]}
        slots={[pinnedSlot]}
        activeSlot={pinnedSlot}
        questionTypes={[QT_STIMULUS]}
        onClose={vi.fn()}
        onApply={vi.fn()}
      />,
    )
    const pinnedCheckbox = await screen.findByLabelText('Chọn Case Study tải cao không ghim CLO')
    expect(pinnedCheckbox).toBeDisabled()
    expect(screen.getByText('Ngoài phạm vi CLO')).toBeInTheDocument()

    // questionErrors & paperReady accept read-only bank question with cloId='' on open-CLO slot,
    // while still rejecting manual draft without CLO or bank question on CLO-pinned slot
    const bankDraft = {
      ...emptyQuestion(''),
      id: 'q-bank-no-clo',
      originId: 'q-bank-no-clo',
      persisted: true,
      origin: 'bank' as const,
      title: bankDetailNoClo.title,
      content: bankDetailNoClo.content,
      sampleAnswer: 'Ngắn',
      bloomLevel: 'Analyze' as const,
      audioObjectKey: bankDetailNoClo.audioObjectKey,
      hasAudio: true,
      items: createEmptySubItems(3),
      rubric: {
        name: 'Rubric chuẩn',
        description: '',
        totalMaxScore: 10,
        criteria: [
          {
            criterionName: 'Phân tích',
            description: 'Chính xác',
            maxScore: 5,
            weight: 0.5,
            bloomLevel: 'Analyze' as const,
            orderIndex: 1,
          },
          {
            criterionName: 'Giải pháp',
            description: 'Khả thi',
            maxScore: 5,
            weight: 0.5,
            bloomLevel: 'Analyze' as const,
            orderIndex: 2,
          },
        ],
      },
    }
    expect(
      questionErrors(bankDraft, [CLO_1], null, 'Analyze', slotToConstraints(openSlot)),
    ).toEqual({})
    expect(
      questionErrors(bankDraft, [CLO_1], CLO_1.id, 'Analyze', slotToConstraints(pinnedSlot)).cloId,
    ).toContain('CLO1')
    expect(
      questionErrors(
        { ...bankDraft, origin: 'manual', id: undefined, originId: undefined, persisted: false },
        [CLO_1],
        null,
        'Analyze',
        slotToConstraints(openSlot),
      ).cloId,
    ).toBeDefined()

    const openOfficialBp: OfficialBlueprintDto = {
      ...buildV4Blueprint(),
      id: 'bp-open-clo',
      totalQuestions: 1,
      easyCount: 0,
      mediumCount: 0,
      hardCount: 1,
      sections: [
        {
          id: 'sec-open',
          orderIndex: 1,
          title: 'Phần 1',
          description: null,
          durationMinutes: 12,
          hasStrictSlotTimers: true,
          allowSlotCarryOver: true,
          slots: [
            {
              id: 'slot-open-clo',
              sectionId: 'sec-open',
              slotOrderInSection: 1,
              globalOrderIndex: 1,
              questionTypeId: QT_STIMULUS.id,
              questionTypeName: QT_STIMULUS.name,
              archetypeCode: 'STIMULUS_MULTI_ORAL',
              cloId: null,
              cloCode: null,
              difficulty: 'hard',
              bloomLevel: 'Analyze',
              maxPoints: 10,
              inputMode: 'VoiceOnly',
              transcriptBufferSeconds: null,
              hasFollowUp: false,
              maxFollowUpQuestions: 0,
              durationSeconds: 300,
              prepSeconds: null,
              minSubItems: 2,
              maxSubItems: 5,
              gradingMode: 'TRANSCRIPT_RUBRIC',
              maxAudioPlays: 2,
              allowNotepad: true,
              keepStimulusVisible: true,
            },
          ],
        },
      ],
    }
    expect(
      paperReady(
        {
          id: 'paper-open',
          assignmentId: null,
          structureId: 'bp-open-clo',
          courseId: COURSE_UUID,
          sessionId: null,
          createdBy: 'gv-1',
          setCode: 'PRN231-V4',
          status: 'DRAFT',
          reviewNotes: null,
          submittedAt: null,
          approvedAt: null,
          handedOverAt: null,
          generatedAt: '2026-10-01T00:00:00Z',
          isActive: true,
          questions: [
            {
              questionId: 'q-bank-no-clo',
              sourceQuestionId: 'q-bank-no-clo',
              structureSlotId: 'slot-open-clo',
              orderIndex: 1,
              title: bankDetailNoClo.title,
              content: bankDetailNoClo.content,
              sampleAnswer: bankDetailNoClo.sampleAnswer,
              cloId: null,
              bloomLevel: 'Analyze',
              difficulty: 'hard',
              questionTypeId: QT_STIMULUS.id,
              archetypeCode: 'STIMULUS_MULTI_ORAL',
              audioObjectKey: bankDetailNoClo.audioObjectKey,
              hasAudio: true,
              items: bankDetailNoClo.items,
              source: 'manual',
              isBankQuestion: true,
              imageUrl: null,
              imageDescription: null,
              rubricName: 'Rubric chuẩn',
              totalMaxScore: 10,
              criteria: [
                {
                  name: 'Phân tích',
                  description: 'Chính xác',
                  maxScore: 5,
                  weight: 0.5,
                  bloomLevel: 'Analyze',
                  orderIndex: 1,
                },
                {
                  name: 'Giải pháp',
                  description: 'Khả thi',
                  maxScore: 5,
                  weight: 0.5,
                  bloomLevel: 'Analyze',
                  orderIndex: 2,
                },
              ],
            },
          ],
        },
        blueprint,
        [CLO_1],
        openOfficialBp,
      ),
    ).toBe(true)
  })

  it('Wave 2B: EditQuestionDraftDialog gửi clearAudio=true khi xóa Audio, gửi authoringConfigJson="" khi xóa giới hạn từ và dọn sạch state khi đổi archetype', async () => {
    vi.mocked(courseCloService.list).mockResolvedValue([CLO_1])
    vi.mocked(courseQuestionTypeService.list).mockResolvedValue([QT_STIMULUS, QT_WRITING])
    vi.mocked(questionService.updateDraft).mockResolvedValue({ questionId: 'draft-clear-1' })

    const baseDraft: QuestionDetail = {
      id: 'draft-clear-1',
      courseId: COURSE_UUID,
      courseCode: 'ENW492',
      rubricId: 'rub-clear-1',
      title: 'Câu nghe đa ý cần chỉnh sửa',
      content: 'Nghe đoạn audio và trả lời câu hỏi con.',
      sampleAnswer: SAMPLE_MODEL_ANSWER,
      keyPoints: ['Ý chính 1'],
      difficulty: 'medium',
      bloomLevel: 'Apply',
      source: 'manual',
      usageScope: 'exam',
      approvalStatus: 'DRAFT',
      submittedBy: 'gv-1',
      submittedByName: 'GV',
      approvedBy: null,
      approvedByName: null,
      reviewNotes: null,
      isActive: true,
      createdAt: '2026-10-01T00:00:00Z',
      cloId: CLO_1.id,
      cloCode: CLO_1.cloCode,
      questionTypeId: QT_STIMULUS.id,
      questionTypeName: QT_STIMULUS.name,
      archetypeCode: 'STIMULUS_MULTI_ORAL',
      audioObjectKey: 'questions/audio/old-clip.mp3',
      hasAudio: true,
      authoringConfigJson: null,
      itemCount: 1,
      items: [
        {
          id: 'item-old-1',
          orderIndex: 1,
          promptText: 'Câu hỏi con ban đầu',
          expectedAnswer: 'Đáp án chuẩn ban đầu',
          scoringNotes: 'Ghi chú',
          internalWeight: 1,
          promptTtsAudioKey: null,
        },
      ],
      rubric: {
        id: 'rub-clear-1',
        name: 'Rubric chuẩn',
        description: null,
        totalMaxScore: 10,
        criteria: [
          {
            id: 'c-1',
            criterionName: 'Tiêu chí 1',
            description: 'Mô tả 1',
            maxScore: 5,
            weight: 0.5,
            bloomLevel: 'Apply',
            orderIndex: 1,
          },
          {
            id: 'c-2',
            criterionName: 'Tiêu chí 2',
            description: 'Mô tả 2',
            maxScore: 5,
            weight: 0.5,
            bloomLevel: 'Apply',
            orderIndex: 2,
          },
        ],
      },
    }

    // 1. Xóa tệp Audio trên cùng archetype STIMULUS_MULTI_ORAL -> gửi clearAudio: true
    const { rerender, unmount } = render(
      <EditQuestionDraftDialog open question={baseDraft} onClose={vi.fn()} onSaved={vi.fn()} />,
    )

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Xóa tệp âm thanh bài nghe' })).toBeEnabled()
    })
    fireEvent.click(screen.getByRole('button', { name: 'Xóa tệp âm thanh bài nghe' }))
    fireEvent.click(screen.getByRole('button', { name: /Lưu bản nháp/i }))

    await waitFor(() => {
      expect(questionService.updateDraft).toHaveBeenCalledWith(
        'draft-clear-1',
        expect.objectContaining({
          audioObjectKey: null,
          clearAudio: true,
        }),
      )
    })

    // 2. Xóa giới hạn số từ trên TEXT_WRITING -> gửi authoringConfigJson: '' và lọc ký tự không hợp lệ
    vi.mocked(questionService.updateDraft).mockClear()
    const writingDraft: QuestionDetail = {
      ...baseDraft,
      id: 'draft-writing-1',
      questionTypeId: QT_WRITING.id,
      questionTypeName: QT_WRITING.name,
      archetypeCode: 'TEXT_WRITING',
      audioObjectKey: null,
      hasAudio: false,
      authoringConfigJson: JSON.stringify({ minWords: 150, maxWords: 300 }),
      itemCount: 0,
      items: [],
    }
    rerender(
      <EditQuestionDraftDialog open question={writingDraft} onClose={vi.fn()} onSaved={vi.fn()} />,
    )

    const minInput = await screen.findByLabelText('Số từ tối thiểu')
    const maxInput = screen.getByLabelText('Số từ tối đa')
    expect(minInput).toHaveValue('150')
    expect(maxInput).toHaveValue('300')

    // Reject negative / decimal / scientific inputs
    fireEvent.change(minInput, { target: { value: '-50' } })
    fireEvent.change(minInput, { target: { value: '12.5' } })
    fireEvent.change(minInput, { target: { value: '1e3' } })
    expect(minInput).toHaveValue('150')

    fireEvent.change(minInput, { target: { value: '' } })
    fireEvent.change(maxInput, { target: { value: '' } })
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Lưu bản nháp/i })).toBeEnabled()
    })
    fireEvent.click(screen.getByRole('button', { name: /Lưu bản nháp/i }))

    await waitFor(() => {
      expect(questionService.updateDraft).toHaveBeenCalledWith(
        'draft-writing-1',
        expect.objectContaining({
          authoringConfigJson: '',
        }),
      )
    })

    // 3. Đổi từ STIMULUS_MULTI_ORAL (có Audio + câu con) sang TEXT_WRITING -> dọn state sạch, gửi clearAudio=true & items=[]
    vi.mocked(questionService.updateDraft).mockClear()
    rerender(
      <EditQuestionDraftDialog
        open
        question={{ ...baseDraft, id: 'draft-switch-1' }}
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />,
    )

    const qtTrigger = await screen.findByRole('button', { name: 'Chọn Loại câu hỏi thi thật' })
    await waitFor(() => expect(qtTrigger).toBeEnabled())
    fireEvent.click(qtTrigger)

    const writingOption = await screen.findByRole('option', {
      name: /Viết luận ngắn \(ESSAY\) · Viết luận/i,
    })
    expect(
      screen.getByRole('option', { name: /Bài nghe nhiều câu con \(LISTEN_MULTI\) · Ngữ liệu · Đa câu/i }),
    ).toBeInTheDocument()
    fireEvent.click(writingOption)

    // Audio & sub-items editor are hidden and cleared
    expect(screen.queryByLabelText('Câu hỏi con #1')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Xóa tệp âm thanh bài nghe' })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /Lưu bản nháp/i }))
    await waitFor(() => {
      expect(questionService.updateDraft).toHaveBeenCalledWith(
        'draft-switch-1',
        expect.objectContaining({
          questionTypeId: QT_WRITING.id,
          audioObjectKey: null,
          clearAudio: true,
          items: [],
          authoringConfigJson: '',
        }),
      )
    })
    unmount()
  })

  it('Wave 2B: QuestionAudioStimulusField khóa input/nút tải và fail-fast khi thiếu courseId', async () => {
    const onChange = vi.fn()
    const { rerender } = render(
      <QuestionAudioStimulusField audioObjectKey={null} onChange={onChange} />,
    )

    expect(
      screen.getByText('Vui lòng chọn môn học trước khi tải tệp âm thanh.'),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Tải âm thanh' })).toBeDisabled()
    const fileInput = screen.getByLabelText('Chọn tệp âm thanh bài nghe')
    expect(fileInput).toBeDisabled()

    const file = new File(['audio-bytes'], 'clip.mp3', { type: 'audio/mpeg' })
    fireEvent.change(fileInput, { target: { files: [file] } })
    expect(questionService.uploadQuestionAudio).not.toHaveBeenCalled()
    expect(onChange).not.toHaveBeenCalled()

    // When audio already exists without courseId, "Thay tệp nghe" is disabled while "Xóa" stays enabled
    rerender(
      <QuestionAudioStimulusField
        courseId="   "
        audioObjectKey="questions/audio/existing.mp3"
        onChange={onChange}
      />,
    )
    expect(screen.getByRole('button', { name: /Thay tệp nghe/i })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Xóa tệp âm thanh bài nghe' })).toBeEnabled()
  })

  it('Wave 2B: AppealManagementPage hiển thị đúng trọng số câu con (4.00 đ thay vì 6.00 đ của cả slot) và nhãn Câu X · Ý Y', async () => {
    const appealForSubItem: Appeal = {
      id: 'appeal-sub-item-1',
      ticketId: 'ticket-sub-1',
      studentId: 'sv-1',
      studentCode: 'SE170123',
      studentName: 'Nguyễn Minh Quân',
      sessionId: 'sess-1',
      sessionTitle: 'ENW492 · FE',
      submissionId: 'sub-item-2',
      reason: 'Em đã trả lời đủ 2 biện pháp cắt giảm chi phí ở ý 2.',
      status: 'ASSIGNED_TO_LECTURER',
      assignedTo: '33333333-3333-4333-8333-333333333333',
      assignedToName: 'Giảng viên V4',
      reviewedBy: null,
      reviewedByName: null,
      decision: null,
      originalScore: 6.0,
      proposedScore: null,
      reviewNotes: null,
      createdAt: '2026-11-20T08:00:00Z',
      updatedAt: '2026-11-20T08:00:00Z',
      resolvedAt: null,
    }
    const subItemEvidence: AuditEvidenceItem = {
      ticketId: 'ticket-sub-1',
      studentCode: 'SE170123',
      fullName: 'Nguyễn Minh Quân',
      seatNumber: 5,
      status: 'PUBLISHED',
      audioR2Url: null,
      audioHashSha256: null,
      transcriptWhisper: null,
      aiScore: 7.0,
      confidenceScore: 0.9,
      isSuspicious: false,
      suspiciousReason: null,
      cotTrace: null,
      finalScore: 7.0,
      ticketTotalAiScore: 7.0,
      ticketTotalFinalScore: 7.0,
      isLocked: true,
      mainSubmissions: [
        {
          submissionId: 'sub-item-1',
          examQuestionId: 'q-multi-1',
          orderIndex: 1,
          questionTitle: 'Hội thoại kiểm toán quý 3',
          questionContent: 'Nghe đoạn hội thoại và trả lời 2 câu hỏi con.',
          questionImageUrl: null,
          questionImageDescription: null,
          timestampsWhisper: null,
          sectionId: 'sec-1',
          sectionOrderIndex: 1,
          sectionTitle: 'Phần Nghe & Trả lời',
          questionTypeName: QT_STIMULUS.name,
          archetypeCode: 'STIMULUS_MULTI_ORAL',
          gradingMode: 'TRANSCRIPT_RUBRIC',
          questionItemId: 'item-1',
          questionItemOrderIndex: 1,
          questionItemPrompt: 'Ý 1: Nguyên nhân tăng chi phí?',
          questionItemWeight: 1,
          maxPoints: 6,
          aiScore: 8.0,
          finalScore: 8.0,
          weightedAiScore: 1.6,
          weightedFinalScore: 1.6,
          confidenceScore: 0.92,
          isSuspicious: false,
          suspiciousReason: null,
          transcriptWhisper: 'Do giá nguyên liệu tăng.',
          cotTrace: 'Trả lời đủ ý.',
          audioR2Url: 'https://r2.example/sub-1.webm',
          audioHashSha256: 'a'.repeat(64),
        },
        {
          submissionId: 'sub-item-2',
          examQuestionId: 'q-multi-1',
          orderIndex: 1,
          questionTitle: 'Hội thoại kiểm toán quý 3',
          questionContent: 'Nghe đoạn hội thoại và trả lời 2 câu hỏi con.',
          questionImageUrl: null,
          questionImageDescription: null,
          timestampsWhisper: null,
          sectionId: 'sec-1',
          sectionOrderIndex: 1,
          sectionTitle: 'Phần Nghe & Trả lời',
          questionTypeName: QT_STIMULUS.name,
          archetypeCode: 'STIMULUS_MULTI_ORAL',
          gradingMode: 'TRANSCRIPT_RUBRIC',
          questionItemId: 'item-2',
          questionItemOrderIndex: 2,
          questionItemPrompt: 'Ý 2: Hai biện pháp cắt giảm chi phí?',
          questionItemWeight: 2,
          maxPoints: 6,
          aiScore: 6.0,
          finalScore: 6.0,
          weightedAiScore: 2.4,
          weightedFinalScore: 2.4,
          confidenceScore: 0.85,
          isSuspicious: false,
          suspiciousReason: null,
          transcriptWhisper: 'Đàm phán hợp đồng và tối ưu tồn kho.',
          cotTrace: 'Thiếu ví dụ định lượng.',
          audioR2Url: 'https://r2.example/sub-2.webm',
          audioHashSha256: 'b'.repeat(64),
        },
      ],
    }

    vi.mocked(appealsService.list).mockResolvedValue([appealForSubItem])
    vi.mocked(appealsService.getEvidence).mockResolvedValue(subItemEvidence)

    render(
      <MemoryRouter initialEntries={['/lecturer/appeals']}>
        <Routes>
          <Route path="/lecturer/appeals" element={<AppealManagementPage />} />
        </Routes>
      </MemoryRouter>,
    )

    expect(await screen.findByText('Trọng số câu: 4.00 đ')).toBeInTheDocument()
    expect(screen.queryByText('Trọng số câu: 6.00 đ')).not.toBeInTheDocument()
    expect(screen.getByText('Phúc khảo riêng Câu 1 · Ý 2 — thang 10')).toBeInTheDocument()
    expect(
      screen.getByLabelText(/Điểm chấm lại \(Câu 1 · Ý 2 — thang 10\)/i),
    ).toBeInTheDocument()
  })

  it('Wave 2B: ExamPaperAuthoringDialog cho phép AI sinh TEXT_WRITING (loại trừ STIMULUS/ORAL_REPRODUCTION) và PaperBankDialog chặn chọn 2 bản sao cùng sourceQuestionId', async () => {
    const bp = buildV4Blueprint()
    const simpleBp: ExamBlueprint = {
      id: bp.id,
      name: bp.name,
      totalQuestions: 2,
      durationMinutes: 45,
      easyCount: 0,
      mediumCount: 2,
      hardCount: 0,
      cloIds: [CLO_1.id],
    }
    vi.mocked(examPreparationService.availableQuestions).mockResolvedValue([])

    const { unmount } = render(
      <ExamPaperAuthoringDialog
        preparation={{
          courseId: COURSE_UUID,
          courseCode: 'ENW492',
          title: 'Kỳ thi FE ENW492',
          sessionId: 'session-1',
        }}
        assignment={null}
        blueprint={simpleBp}
        officialBlueprint={bp}
        questionTypes={[QT_STIMULUS, QT_WRITING]}
        clos={[CLO_1]}
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />,
    )

    // Slot 1 is STIMULUS_MULTI_ORAL (minSubItems=2 + Audio) -> excluded; Slot 2 is TEXT_WRITING (minSubItems=0, no Audio) -> AI-eligible (1)
    const aiBtn = screen.getByRole('button', { name: /Tạo bằng AI \(1\)/i })
    expect(aiBtn).toBeEnabled()
    unmount()

    // Non-AI archetype (ORAL_REPRODUCTION) remains excluded -> 0 AI-eligible slots
    const bpWithRepro: OfficialBlueprintDto = {
      ...bp,
      sections: bp.sections.map((sec) => ({
        ...sec,
        slots: sec.slots.map((sl) =>
          sl.archetypeCode === 'TEXT_WRITING' ? { ...sl, archetypeCode: 'ORAL_REPRODUCTION' } : sl,
        ),
      })),
    }
    const { unmount: unmountRepro } = render(
      <ExamPaperAuthoringDialog
        preparation={{
          courseId: COURSE_UUID,
          courseCode: 'ENW492',
          title: 'Kỳ thi FE ENW492',
          sessionId: 'session-1',
        }}
        assignment={null}
        blueprint={simpleBp}
        officialBlueprint={bpWithRepro}
        questionTypes={[QT_STIMULUS, QT_WRITING]}
        clos={[CLO_1]}
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />,
    )
    expect(screen.getByRole('button', { name: /Tạo bằng AI \(0\)/i })).toBeDisabled()
    unmountRepro()

    // PaperBankDialog blocks selecting two bank items that share the same sourceQuestionId
    const openSlots: QuestionSlot[] = [
      {
        difficulty: 'medium',
        question: emptyQuestion(CLO_1.id),
        step: 1,
        structureSlotId: 'slot-1',
        questionTypeId: QT_WRITING.id,
        questionTypeName: QT_WRITING.name,
        archetypeCode: 'TEXT_WRITING',
        targetCloId: CLO_1.id,
        targetCloCode: CLO_1.cloCode,
        bloomLevel: 'Apply',
        maxPoints: 5,
      },
      {
        difficulty: 'medium',
        question: emptyQuestion(CLO_1.id),
        step: 1,
        structureSlotId: 'slot-2',
        questionTypeId: QT_WRITING.id,
        questionTypeName: QT_WRITING.name,
        archetypeCode: 'TEXT_WRITING',
        targetCloId: CLO_1.id,
        targetCloCode: CLO_1.cloCode,
        bloomLevel: 'Apply',
        maxPoints: 5,
      },
    ]
    const dupItems: QuestionSummary[] = [
      {
        id: 'q-clone-1',
        courseId: COURSE_UUID,
        courseCode: 'ENW492',
        title: 'Bản sao viết luận 1',
        difficulty: 'medium',
        bloomLevel: 'Apply',
        source: 'manual',
        approvalStatus: 'APPROVED',
        submittedBy: 'gv-1',
        approvedBy: 'tbm-1',
        createdAt: '2026-10-01T00:00:00Z',
        totalRubricScore: 10,
        isActive: true,
        cloId: CLO_1.id,
        cloCode: CLO_1.cloCode,
        questionTypeId: QT_WRITING.id,
        questionTypeName: QT_WRITING.name,
        archetypeCode: 'TEXT_WRITING',
      },
      {
        id: 'q-clone-2',
        courseId: COURSE_UUID,
        courseCode: 'ENW492',
        title: 'Bản sao viết luận 2',
        difficulty: 'medium',
        bloomLevel: 'Apply',
        source: 'manual',
        approvalStatus: 'APPROVED',
        submittedBy: 'gv-1',
        approvedBy: 'tbm-1',
        createdAt: '2026-10-01T00:00:00Z',
        totalRubricScore: 10,
        isActive: true,
        cloId: CLO_1.id,
        cloCode: CLO_1.cloCode,
        questionTypeId: QT_WRITING.id,
        questionTypeName: QT_WRITING.name,
        archetypeCode: 'TEXT_WRITING',
      },
    ]
    vi.mocked(questionService.getQuestions).mockResolvedValue({
      items: dupItems,
      totalCount: 2,
      pageNumber: 1,
      pageSize: 100,
      totalPages: 1,
    })
    vi.mocked(examPreparationService.availableQuestions).mockResolvedValue(
      dupItems.map((item) => ({
        questionId: item.id,
        sourceQuestionId: 'shared-origin-q',
        questionTypeId: QT_WRITING.id,
        questionTypeName: QT_WRITING.name,
        archetypeCode: 'TEXT_WRITING',
        usedCount: 0,
        maxUses: 3,
        remainingUses: 3,
        canSelect: true,
        disabledReason: null,
      })),
    )

    render(
      <PaperBankDialog
        courseId={COURSE_UUID}
        blueprint={simpleBp}
        clos={[CLO_1]}
        slots={openSlots}
        activeSlot={openSlots[0]}
        questionTypes={[QT_WRITING]}
        onClose={vi.fn()}
        onApply={vi.fn()}
      />,
    )

    const cb1 = await screen.findByLabelText('Chọn Bản sao viết luận 1')
    const cb2 = screen.getByLabelText('Chọn Bản sao viết luận 2')
    expect(cb1).not.toBeDisabled()
    expect(cb2).not.toBeDisabled()

    fireEvent.click(cb1)
    expect(cb1).toBeChecked()
    expect(cb1).not.toBeDisabled()
    expect(cb2).toBeDisabled()
    expect(
      screen.getByText('Câu hỏi trùng nguồn với câu đã chọn trong lần chọn này'),
    ).toBeInTheDocument()
  })
})
