import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CreatePracticeQuestionForm } from '@/pages/lecturer/CreateQuestionPage'
import { EditQuestionDraftDialog } from '@/components/question/EditQuestionDraftDialog'
import { PaperQuestionFields } from '@/components/official-exams/PaperQuestionFields'
import { ExamPaperAuthoringDialog } from '@/components/official-exams/ExamPaperAuthoringDialog'
import { emptyQuestion, type QuestionSlot } from '@/lib/examPaperAuthoring'
import { courseService } from '@/services/course.service'
import { courseCloService } from '@/services/courseClo.service'
import { courseQuestionTypeService } from '@/services/courseQuestionType.service'
import { questionService } from '@/services/question.service'
import { examPreparationService } from '@/services/examPreparation.service'
import { speechService } from '@/services/speech.service'
import type { CourseClo } from '@/types/courseClo.types'
import type { CourseQuestionTypeDto, OfficialBlueprintDto } from '@/types/mf04V3.types'
import type { ExamBlueprint, ExamPreparation } from '@/types/examPreparation.types'
import type { QuestionDetail } from '@/types/rubric.types'

vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ user: { id: '11111111-1111-4111-8111-111111111111', role: 'Instructor' } }),
}))
vi.mock('@/services/course.service', () => ({
  courseService: { getLecturerCourses: vi.fn() },
}))
vi.mock('@/services/courseClo.service', () => ({
  courseCloService: { list: vi.fn(), getManagedCourses: vi.fn() },
}))
vi.mock('@/services/courseQuestionType.service', () => ({
  courseQuestionTypeService: { list: vi.fn() },
}))
vi.mock('@/services/question.service', () => ({
  questionService: {
    createDraft: vi.fn(),
    createPracticeQuestion: vi.fn(),
    updateDraft: vi.fn(),
    uploadQuestionImage: vi.fn(),
    uploadQuestionAudio: vi.fn(),
    getQuestionAudioPreviewUrl: vi.fn(),
    getQuestions: vi.fn(),
    getQuestionById: vi.fn(),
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
vi.mock('@/components/common/FilterDropMenu', () => ({
  FilterDropMenu: ({
    label,
    value,
    options,
    onChange,
  }: {
    label: string
    value: string | string[]
    options: Array<{ value: string; label: string }>
    onChange: (value: string) => void
  }) => {
    const isMultiple = Array.isArray(value)
    return (
      <select
        aria-label={label}
        multiple={isMultiple}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      >
        {!isMultiple && <option value="">Chọn</option>}
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    )
  },
}))

const SE_COURSE_ID = '22222222-2222-4222-8222-222222222221'
const ENT_COURSE_ID = '22222222-2222-4222-8222-222222222222'
const CLO_SE_ID = '33333333-3333-4333-8333-333333333331'
const CLO_ENT_ID = '33333333-3333-4333-8333-333333333332'
const SAMPLE_ANSWER =
  'Đây là đáp án mẫu đạt trên 50 ký tự để phục vụ kiểm thử tách audio ENT/SE và nút nghe thử TTS.'

const SE_CLOS: CourseClo[] = [
  {
    id: CLO_SE_ID,
    courseId: SE_COURSE_ID,
    cloCode: 'CLO1',
    description: 'Thiết kế kiến trúc hệ thống',
    bloomLevel: 'Analyze',
    orderIndex: 1,
    isActive: true,
    createdAt: '2026-10-01T00:00:00Z',
  },
]

const ENT_CLOS: CourseClo[] = [
  {
    id: CLO_ENT_ID,
    courseId: ENT_COURSE_ID,
    cloCode: 'CLO1',
    description: 'Listening and Speaking interaction',
    bloomLevel: 'Apply',
    orderIndex: 1,
    isActive: true,
    createdAt: '2026-10-01T00:00:00Z',
  },
]

const QT_SE_CASE: CourseQuestionTypeDto = {
  id: '44444444-4444-4444-8444-444444444441',
  courseId: SE_COURSE_ID,
  code: 'CASE_MULTI_ORAL',
  name: 'Tình huống hệ thống & Đa câu hỏi vấn đáp',
  description: 'Case study & sơ đồ',
  archetypeCode: 'STIMULUS_MULTI_ORAL',
  displayOrder: 1,
  isActive: true,
  usageCount: 0,
  createdBy: 'dh-1',
  createdAt: '2026-10-01T00:00:00Z',
  updatedAt: '2026-10-01T00:00:00Z',
}

const QT_ENT_STANDARD: CourseQuestionTypeDto = {
  id: '44444444-4444-4444-8444-444444444442',
  courseId: ENT_COURSE_ID,
  code: 'STANDARD',
  name: 'Speaking Standard',
  description: 'Standard speaking',
  archetypeCode: 'ORAL_STANDARD',
  displayOrder: 1,
  isActive: true,
  usageCount: 0,
  createdBy: 'dh-1',
  createdAt: '2026-10-01T00:00:00Z',
  updatedAt: '2026-10-01T00:00:00Z',
}

const QT_ENT_STIMULUS: CourseQuestionTypeDto = {
  id: '44444444-4444-4444-8444-444444444443',
  courseId: ENT_COURSE_ID,
  code: 'LISTENING_SPEAKING',
  name: 'Nghe ngữ liệu Audio & Trả lời',
  description: 'Audio listening',
  archetypeCode: 'STIMULUS_MULTI_ORAL',
  displayOrder: 2,
  isActive: true,
  usageCount: 0,
  createdBy: 'dh-1',
  createdAt: '2026-10-01T00:00:00Z',
  updatedAt: '2026-10-01T00:00:00Z',
}

const QT_ENT_AUDIO_QA: CourseQuestionTypeDto = {
  id: '44444444-4444-4444-8444-444444444444',
  courseId: ENT_COURSE_ID,
  code: 'AUDIO_QA',
  name: 'Nghe câu hỏi & Trả lời miệng',
  description: 'Audio prompt Q&A',
  archetypeCode: 'AUDIO_PROMPT_ORAL',
  displayOrder: 3,
  isActive: true,
  usageCount: 0,
  createdBy: 'dh-1',
  createdAt: '2026-10-01T00:00:00Z',
  updatedAt: '2026-10-01T00:00:00Z',
}

function makeEditQuestion(overrides: Partial<QuestionDetail> = {}): QuestionDetail {
  return {
    id: 'q-edit-1',
    courseId: SE_COURSE_ID,
    courseCode: 'PRN231',
    cloId: CLO_SE_ID,
    cloCode: 'CLO1',
    questionTypeId: QT_SE_CASE.id,
    questionTypeName: QT_SE_CASE.name,
    archetypeCode: 'STIMULUS_MULTI_ORAL',
    usageScope: 'exam',
    rubricId: 'rubric-1',
    title: 'Case Study PRN231',
    content: 'Phân tích kiến trúc hệ thống phân tán và trả lời các câu hỏi con.',
    sampleAnswer: SAMPLE_ANSWER,
    keyPoints: ['CQRS'],
    difficulty: 'medium',
    bloomLevel: 'Analyze',
    source: 'manual',
    approvalStatus: 'DRAFT',
    submittedBy: 'gv-1',
    submittedByName: 'GV',
    approvedBy: null,
    approvedByName: null,
    reviewNotes: null,
    isActive: true,
    createdAt: '2026-10-01T00:00:00Z',
    audioObjectKey: null,
    hasAudio: false,
    items: [
      {
        id: 'item-1',
        orderIndex: 1,
        promptText: 'Câu con 1',
        expectedAnswer: 'Đáp án 1',
        scoringNotes: 'Đủ ý',
        internalWeight: 1,
        promptTtsAudioKey: null,
      },
    ],
    rubric: {
      id: 'rubric-1',
      name: 'Rubric chuẩn',
      description: null,
      totalMaxScore: 10,
      criteria: [
        {
          id: 'c1',
          criterionName: 'Tiêu chí 1',
          description: '',
          maxScore: 5,
          weight: 0.5,
          bloomLevel: 'Analyze',
          orderIndex: 1,
        },
        {
          id: 'c2',
          criterionName: 'Tiêu chí 2',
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

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(courseService.getLecturerCourses).mockResolvedValue([
    { id: SE_COURSE_ID, code: 'PRN231', name: 'Building Cross-Platform Back-End Application With .NET' },
    { id: ENT_COURSE_ID, code: 'ENT303', name: 'English 3' },
  ])
  vi.mocked(courseCloService.list).mockImplementation(async (cId) =>
    cId === ENT_COURSE_ID ? ENT_CLOS : SE_CLOS,
  )
  vi.mocked(courseQuestionTypeService.list).mockImplementation(async (cId) =>
    cId === ENT_COURSE_ID ? [QT_ENT_STANDARD, QT_ENT_STIMULUS, QT_ENT_AUDIO_QA] : [QT_SE_CASE],
  )
  vi.mocked(questionService.createDraft).mockResolvedValue({ questionId: 'created-exam-1' })
  vi.mocked(questionService.updateDraft).mockResolvedValue({
    questionId: 'q-edit-1',
    rubricId: 'rubric-1',
    approvalStatus: 'DRAFT',
  } as never)
  vi.mocked(questionService.uploadQuestionAudio).mockResolvedValue({
    audioObjectKey: 'questions/audio/ent-clip.mp3',
    previewUrl: 'https://r2.example/ent-clip.mp3',
    expiresAt: '2026-12-07T18:00:00Z',
    contentType: 'audio/mpeg',
    sizeBytes: 100_000,
  })
  vi.mocked(examPreparationService.availableQuestions).mockResolvedValue([])
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('Package 1 + Package 3 — CreatePracticeQuestionForm', () => {
  it('shows optional QuestionAudioStimulusField for STIMULUS_MULTI_ORAL/ORAL_STANDARD across SE & ENT, hides parent audio for AUDIO_PROMPT_ORAL, and resets uploaded audio when switching course', async () => {
    render(
      <MemoryRouter>
        <CreatePracticeQuestionForm initialUsageScope="exam" />
      </MemoryRouter>,
    )

    fireEvent.click(screen.getByRole('button', { name: /Soạn câu hỏi thủ công/i }))
    await waitFor(() =>
      expect(screen.getByRole('option', { name: /CASE_MULTI_ORAL/i })).toBeInTheDocument(),
    )

    // SE course (PRN231) with STIMULUS_MULTI_ORAL now allows optional parent stimulus audio
    fireEvent.change(screen.getByRole('combobox', { name: 'Chọn Loại câu hỏi thi thật' }), {
      target: { value: QT_SE_CASE.id },
    })
    expect(screen.getByText(/^Tệp âm thanh/i)).toBeInTheDocument()
    expect(screen.getByText(/^Tệp âm thanh/i).parentElement?.parentElement).toHaveTextContent('Tùy chọn')

    // Switch to ENT303
    fireEvent.change(screen.getByRole('combobox', { name: 'Chọn môn học' }), {
      target: { value: ENT_COURSE_ID },
    })
    await waitFor(() =>
      expect(screen.getByRole('option', { name: /Speaking Standard/i })).toBeInTheDocument(),
    )

    // ENT ORAL_STANDARD -> shown & optional
    fireEvent.change(screen.getByRole('combobox', { name: 'Chọn Loại câu hỏi thi thật' }), {
      target: { value: QT_ENT_STANDARD.id },
    })
    expect(screen.getByText(/^Tệp âm thanh/i)).toBeInTheDocument()
    expect(screen.getByText(/^Tệp âm thanh/i).parentElement?.parentElement).toHaveTextContent('Tùy chọn')

    // ENT STIMULUS_MULTI_ORAL -> shown & optional, supports uploading stimulus audio
    fireEvent.change(screen.getByRole('combobox', { name: 'Chọn Loại câu hỏi thi thật' }), {
      target: { value: QT_ENT_STIMULUS.id },
    })
    const audioFile = new File(['mp3'], 'listening.mp3', { type: 'audio/mpeg' })
    fireEvent.change(screen.getByLabelText('Chọn tệp âm thanh bài nghe'), {
      target: { files: [audioFile] },
    })
    await waitFor(() => expect(questionService.uploadQuestionAudio).toHaveBeenCalledTimes(1))
    expect(screen.getByText('ent-clip.mp3')).toBeInTheDocument()

    // ENT AUDIO_PROMPT_ORAL uses per-item promptTtsAudioKey, so parent stimulus audio field is hidden
    fireEvent.change(screen.getByRole('combobox', { name: 'Chọn Loại câu hỏi thi thật' }), {
      target: { value: QT_ENT_AUDIO_QA.id },
    })
    expect(screen.queryByLabelText('Chọn tệp âm thanh bài nghe')).not.toBeInTheDocument()

    // Switch back to SE -> optional STIMULUS_MULTI_ORAL field reappears cleanly without stale ENT clip
    fireEvent.change(screen.getByRole('combobox', { name: 'Chọn môn học' }), {
      target: { value: SE_COURSE_ID },
    })
    await waitFor(() =>
      expect(screen.getByRole('option', { name: /CASE_MULTI_ORAL/i })).toBeInTheDocument(),
    )
    expect(screen.getByText(/^Tệp âm thanh/i)).toBeInTheDocument()
    expect(screen.queryByText('ent-clip.mp3')).not.toBeInTheDocument()
  })

  it('shows TTS helper hint and triggers speechService.speak with preferExpressive=true and course-aware stylePrompt', async () => {
    const speakSpy = vi.spyOn(speechService, 'speak').mockResolvedValue(undefined)

    render(
      <MemoryRouter>
        <CreatePracticeQuestionForm initialUsageScope="exam" />
      </MemoryRouter>,
    )

    fireEvent.click(screen.getByRole('button', { name: /Soạn câu hỏi thủ công/i }))
    await waitFor(() => expect(screen.getByRole('option', { name: /PRN231/i })).toBeInTheDocument())

    expect(screen.getByText(/Mẹo đọc TTS:/i)).toBeInTheDocument()
    const previewBtn = screen.getByRole('button', { name: 'Nghe thử TTS' })
    expect(previewBtn).toBeDisabled()

    fireEvent.change(
      screen.getByPlaceholderText('Viết đầy đủ yêu cầu mà sinh viên cần trình bày...'),
      { target: { value: 'Giải thích **Clean Architecture** || kèm ví dụ.' } },
    )
    expect(previewBtn).toBeEnabled()

    fireEvent.click(previewBtn)
    await waitFor(() =>
      expect(speakSpy).toHaveBeenCalledWith('Giải thích **Clean Architecture** || kèm ví dụ.', {
        preferExpressive: true,
        stylePrompt: 'examiner_clear',
      }),
    )

    // Switch to ENT303 -> uses ent_natural_stress
    fireEvent.change(screen.getByRole('combobox', { name: 'Chọn môn học' }), {
      target: { value: ENT_COURSE_ID },
    })
    await waitFor(() =>
      expect(screen.getByRole('option', { name: /Speaking Standard/i })).toBeInTheDocument(),
    )

    fireEvent.click(screen.getByRole('button', { name: 'Nghe thử TTS' }))
    await waitFor(() =>
      expect(speakSpy).toHaveBeenLastCalledWith('Giải thích **Clean Architecture** || kèm ví dụ.', {
        preferExpressive: true,
        stylePrompt: 'ent_natural_stress',
      }),
    )
  })
})

describe('Package 1 — EditQuestionDraftDialog ENT vs SE Audio', () => {
  it('shows optional audio field for SE STIMULUS_MULTI_ORAL without audio and omits audioObjectKey on save when unchanged', async () => {
    render(
      <EditQuestionDraftDialog
        open
        question={makeEditQuestion({ courseCode: 'SWD392', audioObjectKey: null })}
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />,
    )

    await waitFor(() => expect(screen.getByRole('button', { name: 'Lưu bản nháp' })).toBeEnabled())
    expect(screen.getByText(/^Tệp âm thanh/i)).toBeInTheDocument()
    expect(screen.getAllByText('Tùy chọn').length).toBeGreaterThanOrEqual(1)

    fireEvent.click(screen.getByRole('button', { name: 'Lưu bản nháp' }))
    await waitFor(() => expect(questionService.updateDraft).toHaveBeenCalledTimes(1))
    const payload = vi.mocked(questionService.updateDraft).mock.calls[0][1]
    expect(payload).toEqual(expect.objectContaining({ audioObjectKey: null, clearAudio: false }))
  })

  it('keeps optional audio upload field for SE after removing existing audio and sends clearAudio=true', async () => {
    render(
      <EditQuestionDraftDialog
        open
        question={makeEditQuestion({
          courseCode: 'PRN231',
          audioObjectKey: 'questions/audio/legacy-se.mp3',
          hasAudio: true,
        })}
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />,
    )

    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Xóa tệp âm thanh bài nghe' })).toBeEnabled(),
    )
    fireEvent.click(screen.getByRole('button', { name: 'Xóa tệp âm thanh bài nghe' }))

    // Archetype STIMULUS_MULTI_ORAL keeps the optional audio field ready for replacement upload
    expect(screen.getByText(/^Tệp âm thanh/i)).toBeInTheDocument()
    expect(screen.getByLabelText('Chọn tệp âm thanh bài nghe')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Lưu bản nháp' }))
    await waitFor(() =>
      expect(questionService.updateDraft).toHaveBeenCalledWith(
        'q-edit-1',
        expect.objectContaining({ audioObjectKey: null, clearAudio: true }),
      ),
    )
  })

  it('shows audio field for ENT exam questions (ORAL_STANDARD, STIMULUS_MULTI_ORAL, AUDIO_PROMPT_ORAL)', async () => {
    render(
      <EditQuestionDraftDialog
        open
        question={makeEditQuestion({
          courseId: ENT_COURSE_ID,
          courseCode: 'ENT403',
          cloId: CLO_ENT_ID,
          questionTypeId: QT_ENT_STANDARD.id,
          questionTypeName: QT_ENT_STANDARD.name,
          archetypeCode: 'ORAL_STANDARD',
          audioObjectKey: null,
          items: [],
        })}
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />,
    )

    await waitFor(() =>
      expect(screen.getByText(/^Tệp âm thanh/i)).toBeInTheDocument(),
    )
    expect(screen.getByText(/^Tệp âm thanh/i).parentElement?.parentElement).toHaveTextContent('Tùy chọn')
  })
})

describe('Package 1 + Package 3 — PaperQuestionFields & ExamPaperAuthoringDialog', () => {
  it('shows optional audio field for STIMULUS_MULTI_ORAL across SE and ENT without maxAudioPlays, hides parent audio for AUDIO_PROMPT_ORAL, and triggers TTS preview', async () => {
    const speakSpy = vi.spyOn(speechService, 'speak').mockResolvedValue(undefined)
    const stimulusSlot: QuestionSlot = {
      difficulty: 'medium',
      step: 1,
      archetypeCode: 'STIMULUS_MULTI_ORAL',
      targetCloId: CLO_SE_ID,
      targetCloCode: 'CLO1',
      minSubItems: 1,
      maxSubItems: 3,
      maxAudioPlays: null,
      question: {
        ...emptyQuestion(CLO_SE_ID),
        content: 'Phân tích **Microservices** || và nêu ưu nhược điểm.',
      },
    }

    const { rerender } = render(
      <PaperQuestionFields
        courseId={SE_COURSE_ID}
        courseCode="SWD392"
        slot={stimulusSlot}
        index={0}
        clos={SE_CLOS}
        errors={{}}
        busy={false}
        onChange={vi.fn()}
        onStep={vi.fn()}
        onUploading={vi.fn()}
      />,
    )

    expect(screen.getByText(/^Tệp âm thanh/i)).toBeInTheDocument()
    expect(screen.getByText(/Mẹo đọc TTS:/i)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Nghe thử TTS' }))
    await waitFor(() =>
      expect(speakSpy).toHaveBeenCalledWith('Phân tích **Microservices** || và nêu ưu nhược điểm.', {
        preferExpressive: true,
        stylePrompt: 'examiner_clear',
      }),
    )

    // ENT course shows audio field even when maxAudioPlays is null
    rerender(
      <PaperQuestionFields
        courseId={ENT_COURSE_ID}
        courseCode="ENT503"
        slot={stimulusSlot}
        index={0}
        clos={ENT_CLOS}
        errors={{}}
        busy={false}
        onChange={vi.fn()}
        onStep={vi.fn()}
        onUploading={vi.fn()}
      />,
    )
    expect(screen.getByText(/^Tệp âm thanh/i)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Nghe thử TTS' }))
    await waitFor(() =>
      expect(speakSpy).toHaveBeenLastCalledWith(
        'Phân tích **Microservices** || và nêu ưu nhược điểm.',
        {
          preferExpressive: true,
          stylePrompt: 'ent_natural_stress',
        },
      ),
    )

    // AUDIO_PROMPT_ORAL uses per-item audio, so parent stimulus audio field is hidden
    rerender(
      <PaperQuestionFields
        courseId={ENT_COURSE_ID}
        courseCode="ENT503"
        slot={{ ...stimulusSlot, archetypeCode: 'AUDIO_PROMPT_ORAL', questionTypeCode: 'AUDIO_QA' }}
        index={0}
        clos={ENT_CLOS}
        errors={{}}
        busy={false}
        onChange={vi.fn()}
        onStep={vi.fn()}
        onUploading={vi.fn()}
      />,
    )
    expect(screen.queryByLabelText('Chọn tệp âm thanh bài nghe')).not.toBeInTheDocument()
  })

  it('ExamPaperAuthoringDialog passes courseCode to PaperQuestionFields and allows optional stimulus audio for STIMULUS_MULTI_ORAL without maxAudioPlays', () => {
    const bp: OfficialBlueprintDto = {
      id: 'bp-se-1',
      courseId: SE_COURSE_ID,
      courseCode: 'PRN231',
      name: 'Khung đề SE',
      structureKind: 'OFFICIAL',
      version: 1,
      parentStructureId: null,
      totalQuestions: 1,
      durationMinutes: 15,
      easyCount: 0,
      mediumCount: 1,
      hardCount: 0,
      requiredSetCount: 2,
      isActive: true,
      isReferenced: false,
      createdBy: 'dh-1',
      createdAt: '2026-10-01T00:00:00Z',
      sections: [
        {
          id: 'sec-1',
          orderIndex: 1,
          title: 'Phần 1',
          description: null,
          durationMinutes: 15,
          hasStrictSlotTimers: false,
          allowSlotCarryOver: true,
          slots: [
            {
              id: 'slot-1',
              sectionId: 'sec-1',
              slotOrderInSection: 1,
              globalOrderIndex: 1,
              questionTypeId: QT_SE_CASE.id,
              questionTypeName: QT_SE_CASE.name,
              archetypeCode: 'STIMULUS_MULTI_ORAL',
              gradingMode: 'TRANSCRIPT_RUBRIC',
              difficulty: 'medium',
              cloId: CLO_SE_ID,
              cloCode: 'CLO1',
              bloomLevel: 'Analyze',
              maxPoints: 10,
              inputMode: 'VoiceOnly',
              transcriptBufferSeconds: null,
              hasFollowUp: false,
              maxFollowUpQuestions: 0,
              durationSeconds: null,
              prepSeconds: 30,
              minSubItems: 1,
              maxSubItems: 3,
              maxAudioPlays: null,
              allowNotepad: true,
              keepStimulusVisible: true,
              contextSourceSlotId: null,
              contextSourceGlobalOrderIndex: null,
            },
          ],
        },
      ],
    }
    const simpleBp: ExamBlueprint = {
      id: bp.id,
      name: bp.name,
      totalQuestions: 1,
      durationMinutes: 15,
      easyCount: 0,
      mediumCount: 1,
      hardCount: 0,
      cloIds: [CLO_SE_ID],
    }
    const prep: Pick<ExamPreparation, 'courseId' | 'courseCode' | 'title'> & {
      sessionId?: string | null
    } = {
      courseId: SE_COURSE_ID,
      courseCode: 'PRN231',
      title: 'Kỳ thi FE PRN231',
      sessionId: 'session-se-1',
    }

    render(
      <ExamPaperAuthoringDialog
        preparation={prep}
        assignment={null}
        blueprint={simpleBp}
        officialBlueprint={bp}
        questionTypes={[QT_SE_CASE]}
        clos={SE_CLOS}
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />,
    )

    expect(screen.getByText(/^Tệp âm thanh/i)).toBeInTheDocument()
    expect(screen.getAllByText('Tùy chọn').length).toBeGreaterThanOrEqual(1)
  })
})
