import { ToastHost } from '@/components/common/toast'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { CreatePracticeQuestionForm, CreateQuestionPage } from '../CreateQuestionPage'
import { ROUTE_PATHS } from '@/routes/routePaths'
import { courseService } from '@/services/course.service'
import { courseCloService } from '@/services/courseClo.service'
import { courseQuestionTypeService } from '@/services/courseQuestionType.service'
import { questionService } from '@/services/question.service'
import type { CourseQuestionTypeDto } from '@/types/mf04V3.types'

let authRole = 'Instructor'
vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ user: { id: '11111111-1111-4111-8111-111111111111', role: authRole } }),
}))
vi.mock('@/services/course.service', () => ({ courseService: { getLecturerCourses: vi.fn() } }))
vi.mock('@/services/courseClo.service', () => ({
  courseCloService: { list: vi.fn(), getManagedCourses: vi.fn() },
}))
vi.mock('@/services/courseQuestionType.service', () => ({
  courseQuestionTypeService: { list: vi.fn() },
}))
vi.mock('@/services/question.service', () => ({
  questionService: {
    createPracticeQuestion: vi.fn(),
    batchApprove: vi.fn(),
    batchSubmitForReview: vi.fn(),
    generateFromClo: vi.fn(),
    uploadQuestionImage: vi.fn(),
    uploadQuestionAudio: vi.fn(),
    transcribeStimulusAudio: vi.fn(),
  },
}))
vi.mock('@/components/common/FilterDropMenu', () => ({
  FilterDropMenu: ({ label, value, options, onChange }: {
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
        {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select>
    )
  },
}))

const courseId = '22222222-2222-4222-8222-222222222222'
const cloId = '33333333-3333-4333-8333-333333333333'
const englishCourseId = '44444444-4444-4444-8444-444444444444'
const englishQuestionTypes: CourseQuestionTypeDto[] = [
  {
    id: '55555555-5555-4555-8555-555555555555', courseId: englishCourseId,
    code: 'READING', name: 'Reading passage', description: null, displayOrder: 1,
    isActive: true, usageCount: 0, archetypeCode: 'STIMULUS_MULTI_ORAL',
    createdBy: null, createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z',
  },
  {
    id: '66666666-6666-4666-8666-666666666666', courseId: englishCourseId,
    code: 'STANDARD', name: 'Question and answer', description: null, displayOrder: 2,
    isActive: true, usageCount: 0, archetypeCode: 'ORAL_STANDARD',
    createdBy: null, createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z',
  },
  {
    id: '77777777-7777-4777-8777-777777777777', courseId: englishCourseId,
    code: 'AI_ROLEPLAY', name: 'Roleplay', description: null, displayOrder: 3,
    isActive: true, usageCount: 0, archetypeCode: 'AI_ROLEPLAY',
    createdBy: null, createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z',
  },
  {
    id: '88888888-8888-4888-8888-888888888888', courseId: englishCourseId,
    code: 'AUDIO_PROMPT', name: 'Audio prompt', description: null, displayOrder: 4,
    isActive: true, usageCount: 0, archetypeCode: 'AUDIO_PROMPT_ORAL',
    createdBy: null, createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z',
  },
]

describe('CreatePracticeQuestionForm CLO binding', () => {
  beforeEach(() => {
    authRole = 'Instructor'
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      configurable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: true,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    })
    vi.mocked(courseService.getLecturerCourses).mockResolvedValue([
      { id: courseId, code: 'PRF192', name: 'Programming Fundamentals' },
    ])
    vi.mocked(courseCloService.getManagedCourses).mockResolvedValue([
      { id: courseId, code: 'PRF192', name: 'Programming Fundamentals' },
    ])
    vi.mocked(courseCloService.list).mockResolvedValue([{
      id: cloId, courseId, cloCode: 'CLO1', description: 'Giải thích thuật toán',
      bloomLevel: 'Understand', orderIndex: 1, isActive: true, createdAt: '2026-11-17T00:00:00Z',
    }])
    vi.mocked(courseQuestionTypeService.list).mockResolvedValue([])
    vi.mocked(questionService.createPracticeQuestion).mockResolvedValue({ questionId: 'question-1' })
    vi.mocked(questionService.generateFromClo).mockResolvedValue({
      courseId,
      courseCode: 'PRF192',
      source: 'flm_api',
      generatedCount: 0,
      questions: [],
    })
    vi.mocked(questionService.uploadQuestionAudio).mockResolvedValue({
      audioObjectKey: 'questions/source/listening.mp3',
      previewUrl: 'https://example.test/listening.mp3',
      expiresAt: '2026-12-30T00:00:00Z',
      contentType: 'audio/mpeg',
      sizeBytes: 2048,
    })
    vi.mocked(questionService.transcribeStimulusAudio).mockResolvedValue({
      courseId: englishCourseId,
      audioObjectKey: 'questions/source/listening.mp3',
      transcript: 'The original listening transcript.',
      rawTranscript: 'The original listening transcript.',
      provider: 'speech',
      usedFallback: false,
      confidenceScore: 0.98,
    })
    vi.mocked(questionService.batchApprove).mockResolvedValue({
      approvedCount: 1,
      questionIds: ['approved-q-1'],
    })
  })

  afterEach(() => { cleanup(); vi.resetAllMocks() })

  it('does not offer the official question bank to a department head', async () => {
    authRole = 'DepartmentHead'
    render(<MemoryRouter><CreatePracticeQuestionForm initialUsageScope="exam" /></MemoryRouter>)
    fireEvent.click(screen.getByRole('button', { name: /Soạn câu hỏi thủ công/i }))

    const bankPicker = screen.getByRole('combobox', { name: 'Kho lưu câu hỏi' })
    expect(bankPicker).toHaveValue('practice')
    expect(screen.queryByRole('option', { name: /Kho Đề thi thật/i })).not.toBeInTheDocument()
  })

  it('limits English practice question types to active non-Part-4 archetypes and sends source metadata', async () => {
    vi.mocked(courseService.getLecturerCourses).mockResolvedValue([
      { id: englishCourseId, code: 'ENT104', name: 'English Preparation 2' },
    ])
    vi.mocked(courseCloService.list).mockResolvedValue([])
    vi.mocked(courseQuestionTypeService.list).mockResolvedValue(englishQuestionTypes)
    vi.mocked(questionService.generateFromClo).mockResolvedValue({
      courseId: englishCourseId,
      courseCode: 'ENT104',
      source: 'flm_api',
      generatedCount: 0,
      questions: [],
    })

    render(<MemoryRouter><CreatePracticeQuestionForm /></MemoryRouter>)
    fireEvent.click(screen.getByRole('button', { name: /Tạo bộ câu hỏi bằng AI/i }))

    const questionTypePicker = await screen.findByLabelText('Chọn Loại câu hỏi luyện tập')
    expect(await screen.findByRole('option', { name: /Question and answer/ })).toBeInTheDocument()
    expect(screen.queryByRole('option', { name: /Roleplay/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('option', { name: /Audio prompt/ })).not.toBeInTheDocument()

    fireEvent.change(questionTypePicker, { target: { value: englishQuestionTypes[1].id } })
    fireEvent.change(screen.getByLabelText('Trình độ CEFR'), { target: { value: 'B1' } })
    fireEvent.change(screen.getByLabelText('Chủ đề câu hỏi'), { target: { value: 'Healthy habits' } })
    fireEvent.click(screen.getByRole('button', { name: 'Tạo bộ câu hỏi bằng AI' }))

    await waitFor(() => expect(questionService.generateFromClo).toHaveBeenCalledWith(
      expect.objectContaining({
        targetBank: 'PRACTICE',
        questionTypeId: englishQuestionTypes[1].id,
        cefrLevel: 'B1',
        topic: 'Healthy habits',
        subItemCount: 1,
        sourcePassage: null,
        audioObjectKey: null,
      }),
    ))
  })

  it('requires review of the editable audio transcript before English listening generation', async () => {
    vi.mocked(courseService.getLecturerCourses).mockResolvedValue([
      { id: englishCourseId, code: 'ENT104', name: 'English Preparation 2' },
    ])
    vi.mocked(courseCloService.list).mockResolvedValue([])
    vi.mocked(courseQuestionTypeService.list).mockResolvedValue(englishQuestionTypes)
    vi.mocked(questionService.generateFromClo).mockResolvedValue({
      courseId: englishCourseId,
      courseCode: 'ENT104',
      source: 'flm_api',
      generatedCount: 0,
      questions: [],
    })

    render(<MemoryRouter><CreatePracticeQuestionForm initialUsageScope="exam" /></MemoryRouter>)
    fireEvent.click(screen.getByRole('button', { name: /Tạo bộ câu hỏi bằng AI/i }))
    const officialQuestionTypePicker = await screen.findByLabelText('Chọn Loại câu hỏi thi thật')
    await screen.findByRole('option', { name: /Audio prompt/ })
    fireEvent.change(officialQuestionTypePicker, { target: { value: englishQuestionTypes[3].id } })
    fireEvent.change(screen.getByLabelText('Trình độ CEFR'), { target: { value: 'A2' } })

    const audioInput = screen.getByLabelText('Tải tệp âm thanh học liệu MP3 hoặc WAV')
    fireEvent.change(audioInput, {
      target: { files: [new File(['audio'], 'lesson.mp3', { type: 'audio/mpeg' })] },
    })
    expect(await screen.findByLabelText('Transcript học liệu nghe')).toHaveValue(
      'The original listening transcript.',
    )
    expect(questionService.transcribeStimulusAudio).toHaveBeenCalledWith(
      { courseId: englishCourseId, audioObjectKey: 'questions/source/listening.mp3' },
      expect.any(AbortSignal),
    )

    fireEvent.change(screen.getByLabelText('Transcript học liệu nghe'), {
      target: { value: 'The corrected listening transcript.' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Tạo bộ câu hỏi bằng AI' }))
    expect(await screen.findByText('Rà soát bản gỡ băng và xác nhận trước khi sinh câu hỏi.')).toBeInTheDocument()
    expect(questionService.generateFromClo).not.toHaveBeenCalled()

    fireEvent.click(screen.getByLabelText(/Tôi đã nghe và rà soát transcript/))
    fireEvent.click(screen.getByRole('button', { name: 'Tạo bộ câu hỏi bằng AI' }))
    await waitFor(() => expect(questionService.generateFromClo).toHaveBeenCalledWith(
      expect.objectContaining({
        targetBank: 'OFFICIAL',
        questionTypeId: englishQuestionTypes[3].id,
        cefrLevel: 'A2',
        audioObjectKey: 'questions/source/listening.mp3',
        verifiedTranscript: 'The corrected listening transcript.',
      }),
    ))
  })

  it('passes generated question type, audio, config and child items to the practice create API', async () => {
    vi.mocked(courseService.getLecturerCourses).mockResolvedValue([
      { id: englishCourseId, code: 'ENT104', name: 'English Preparation 2' },
    ])
    vi.mocked(courseCloService.list).mockResolvedValue([])
    vi.mocked(courseQuestionTypeService.list).mockResolvedValue(englishQuestionTypes)
    vi.mocked(questionService.generateFromClo).mockResolvedValue({
      courseId: englishCourseId,
      courseCode: 'ENT104',
      source: 'flm_api',
      generatedCount: 1,
      questions: [{
        tempId: 'english-ai-1',
        title: 'Listening for travel details',
        content: 'Answer based on the verified recording.',
        difficulty: 'medium',
        bloomLevel: 'Understand',
        source: 'flm_api',
        usageScope: 'practice',
        modelAnswer: 'The traveler bought a train ticket before arriving at the station.',
        keyPoints: ['train ticket'],
        hasFollowUp: false,
        followUpPrompt: null,
        questionTypeId: englishQuestionTypes[1].id,
        archetypeCode: 'ORAL_STANDARD',
        audioObjectKey: 'questions/source/english.mp3',
        authoringConfigJson: '{"source":"verified-audio"}',
        items: [{
          id: 'generated-item-1',
          orderIndex: 1,
          promptText: 'What did the traveler buy?',
          expectedAnswer: 'A train ticket',
          scoringNotes: 'Accept equivalent wording.',
          internalWeight: 1,
          promptTtsAudioKey: null,
        }],
        rubric: {
          name: 'Listening rubric',
          totalMaxScore: 10,
          criteria: [
            { criterionName: 'Accuracy', description: '', maxScore: 5, weight: 0.5, bloomLevel: 'Understand', orderIndex: 1 },
            { criterionName: 'Clarity', description: '', maxScore: 5, weight: 0.5, bloomLevel: 'Understand', orderIndex: 2 },
          ],
        },
      }],
    })

    render(<MemoryRouter><CreatePracticeQuestionForm /></MemoryRouter>)
    fireEvent.click(screen.getByRole('button', { name: /Tạo bộ câu hỏi bằng AI/i }))
    await screen.findByRole('option', { name: /Question and answer/ })
    fireEvent.change(
      await screen.findByLabelText('Chọn Loại câu hỏi luyện tập'),
      { target: { value: englishQuestionTypes[1].id } },
    )
    fireEvent.change(screen.getByLabelText('Trình độ CEFR'), { target: { value: 'B1' } })
    fireEvent.change(screen.getByLabelText('Chủ đề câu hỏi'), { target: { value: 'Travel' } })
    const generateButton = screen.getByRole('button', { name: 'Tạo bộ câu hỏi bằng AI' })
    await waitFor(() => expect(generateButton).toBeEnabled())
    fireEvent.click(generateButton)

    expect(await screen.findByText('Listening for travel details')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Lưu 1 bản nháp đã chọn/i }))
    await waitFor(() => expect(questionService.createPracticeQuestion).toHaveBeenCalledWith(
      expect.objectContaining({
        courseId: englishCourseId,
        questionTypeId: englishQuestionTypes[1].id,
        audioObjectKey: 'questions/source/english.mp3',
        authoringConfigJson: '{"source":"verified-audio"}',
        items: [expect.objectContaining({
          orderIndex: 1,
          promptText: 'What did the traveler buy?',
          expectedAnswer: 'A train ticket',
          internalWeight: 1,
        })],
      }),
    ))
  })

  it('requires an active course CLO and sends its id when saving a manual practice question', async () => {
    render(<MemoryRouter><CreatePracticeQuestionForm /></MemoryRouter>)
    fireEvent.click(screen.getByRole('button', { name: /Soạn câu hỏi thủ công/i }))
    await waitFor(() => expect(screen.getByRole('option', { name: /CLO1/i })).toBeInTheDocument())

    fireEvent.change(screen.getByPlaceholderText('Tên ngắn gọn giúp nhận diện câu hỏi'),
      { target: { value: 'Thuật toán tìm kiếm' } })
    fireEvent.change(screen.getByPlaceholderText('Viết đầy đủ yêu cầu mà sinh viên cần trình bày...'),
      { target: { value: 'Giải thích thuật toán tìm kiếm nhị phân' } })
    fireEvent.change(screen.getByPlaceholderText('Câu trả lời chuẩn mực dùng làm mốc chấm...'),
      { target: { value: 'Thuật toán tìm kiếm nhị phân chia đôi phạm vi ở từng bước và chỉ áp dụng cho dãy đã sắp xếp.' } })

    fireEvent.click(screen.getByRole('button', { name: /Tiếp tục/i }))
    expect(await screen.findByText('Chọn CLO đang hoạt động của môn học trước khi lưu câu hỏi.')).toBeInTheDocument()
    expect(questionService.createPracticeQuestion).not.toHaveBeenCalled()

    fireEvent.change(screen.getByRole('combobox', { name: 'Chọn CLO cho câu hỏi' }), { target: { value: cloId } })
    fireEvent.click(screen.getByRole('button', { name: /Tiếp tục/i }))
    fireEvent.change(screen.getByPlaceholderText('Ví dụ: Rubric đánh giá kiến trúc'),
      { target: { value: 'Rubric thuật toán' } })
    const criteria = screen.getAllByPlaceholderText('Tên tiêu chí đánh giá')
    fireEvent.change(criteria[0], { target: { value: 'Đúng nguyên lý' } })
    fireEvent.change(criteria[1], { target: { value: 'Giải thích độ phức tạp' } })
    fireEvent.click(screen.getByRole('button', { name: 'Lưu thành bản nháp' }))

    await waitFor(() => expect(questionService.createPracticeQuestion).toHaveBeenCalledWith(
      expect.objectContaining({ courseId, cloId, usageScope: 'practice' }),
    ))
  })

  it('clears prior manual image and disables image upload when editing an AI-generated draft (source=flm_api)', async () => {
    window.scrollTo = vi.fn()
    vi.mocked(questionService.uploadQuestionImage).mockResolvedValue({
      imageUrl: '/uploads/questions/202611/manual.png',
      objectKey: 'questions/202611/manual.png',
      fileName: 'manual.png',
      contentType: 'image/png',
      sizeBytes: 512,
    })
    vi.mocked(questionService.generateFromClo).mockResolvedValue({
      courseId,
      courseCode: 'PRF192',
      source: 'flm_api',
      generatedCount: 1,
      questions: [
        {
          tempId: 'ai-temp-1',
          cloCode: 'CLO1',
          title: 'Độ phức tạp tìm kiếm nhị phân',
          content: 'Trình bày độ phức tạp thời gian của tìm kiếm nhị phân.',
          difficulty: 'medium',
          bloomLevel: 'Understand',
          source: 'flm_api',
          usageScope: 'practice',
          modelAnswer:
            'Tìm kiếm nhị phân giảm một nửa không gian tìm kiếm ở mỗi bước nên có độ phức tạp O(log n) trong trường hợp xấu nhất.',
          keyPoints: ['O(log n)'],
          hasFollowUp: false,
          followUpPrompt: null,
          rubric: {
            name: 'Rubric AI',
            totalMaxScore: 10,
            criteria: [
              {
                criterionName: 'Phân tích đúng',
                maxScore: 5,
                weight: 0.5,
                bloomLevel: 'Understand',
                description: '',
              },
              {
                criterionName: 'Ví dụ minh họa',
                maxScore: 5,
                weight: 0.5,
                bloomLevel: 'Understand',
                description: '',
              },
            ],
          },
        },
      ],
    })

    const { container } = render(
      <MemoryRouter>
        <CreatePracticeQuestionForm />
      </MemoryRouter>,
    )

    fireEvent.click(screen.getByRole('button', { name: /Soạn câu hỏi thủ công/i }))
    await waitFor(() => expect(screen.getByRole('option', { name: /CLO1/i })).toBeInTheDocument())

    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement
    const file = new File(['img'], 'manual.png', { type: 'image/png' })
    fireEvent.change(fileInput, { target: { files: [file] } })

    await waitFor(() => expect(screen.getByLabelText('Mô tả ảnh')).toBeInTheDocument())
    fireEvent.change(screen.getByLabelText('Mô tả ảnh'), { target: { value: 'Ảnh cũ' } })

    fireEvent.click(screen.getByRole('button', { name: 'Đổi cách tạo' }))
    fireEvent.click(screen.getByRole('button', { name: /Tạo bộ câu hỏi bằng AI/i }))
    fireEvent.click(screen.getByRole('button', { name: 'Tạo bộ câu hỏi bằng AI' }))

    expect(await screen.findByText('Độ phức tạp tìm kiếm nhị phân')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Chỉnh sửa trước khi lưu' }))

    expect(
      await screen.findByText('Câu hỏi nguồn AI không hỗ trợ đính kèm hình ảnh.'),
    ).toBeInTheDocument()
    expect(container.querySelector('input[type="file"]')).toBeNull()
    expect(screen.queryByRole('button', { name: /Thêm ảnh|Thay ảnh/ })).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: /Tiếp tục/i }))
    fireEvent.click(screen.getByRole('button', { name: 'Lưu thành bản nháp' }))

    await waitFor(() =>
      expect(questionService.createPracticeQuestion).toHaveBeenCalledWith(
        expect.objectContaining({
          source: 'flm_api',
          imageUrl: null,
          imageDescription: null,
        }),
      ),
    )
  })

  it('validates title <= 300, rubricName <= 200, criterionName <= 200, and maxScore <= 2 decimals', async () => {
    render(
      <MemoryRouter>
        <CreatePracticeQuestionForm />
      </MemoryRouter>,
    )

    fireEvent.click(screen.getByRole('button', { name: /Soạn câu hỏi thủ công/i }))
    await waitFor(() => expect(screen.getByRole('option', { name: /CLO1/i })).toBeInTheDocument())

    fireEvent.change(screen.getByRole('combobox', { name: 'Chọn CLO cho câu hỏi' }), {
      target: { value: cloId },
    })
    fireEvent.change(screen.getByPlaceholderText('Tên ngắn gọn giúp nhận diện câu hỏi'), {
      target: { value: 'T'.repeat(301) },
    })
    fireEvent.change(screen.getByPlaceholderText('Viết đầy đủ yêu cầu mà sinh viên cần trình bày...'), {
      target: { value: 'Nội dung câu hỏi hợp lệ' },
    })
    fireEvent.change(screen.getByPlaceholderText('Câu trả lời chuẩn mực dùng làm mốc chấm...'), {
      target: {
        value:
          'Câu trả lời mẫu đủ 50 ký tự để kiểm tra điều kiện độ dài tiêu đề và rubric.',
      },
    })

    fireEvent.click(screen.getByRole('button', { name: /Tiếp tục/i }))
    expect(
      await screen.findByText('Tiêu đề không được vượt quá 300 ký tự.'),
    ).toBeInTheDocument()

    fireEvent.change(screen.getByPlaceholderText('Tên ngắn gọn giúp nhận diện câu hỏi'), {
      target: { value: 'Tiêu đề hợp lệ' },
    })
    fireEvent.click(screen.getByRole('button', { name: /Tiếp tục/i }))

    fireEvent.change(screen.getByPlaceholderText('Ví dụ: Rubric đánh giá kiến trúc'), {
      target: { value: 'R'.repeat(201) },
    })
    const criteria = screen.getAllByPlaceholderText('Tên tiêu chí đánh giá')
    fireEvent.change(criteria[0], { target: { value: 'C'.repeat(201) } })
    fireEvent.change(criteria[1], { target: { value: 'Tiêu chí 2' } })
    const scoreInputs = screen.getAllByLabelText('Điểm')
    fireEvent.change(scoreInputs[0], { target: { value: '3.333' } })
    fireEvent.change(scoreInputs[1], { target: { value: '6.667' } })

    fireEvent.click(screen.getByRole('button', { name: 'Lưu thành bản nháp' }))

    expect(
      await screen.findByText('Tên rubric không được vượt quá 200 ký tự.'),
    ).toBeInTheDocument()
    expect(screen.getByText('Tên tiêu chí tối đa 200 ký tự.')).toBeInTheDocument()
    expect(
      screen.getAllByText('Điểm chỉ hỗ trợ tối đa 2 chữ số thập phân.'),
    ).toHaveLength(2)
    expect(questionService.createPracticeQuestion).not.toHaveBeenCalled()
  })

  it('rejects 1e-9 (< 0.01) and 5.000000001 criterion scores on manual step 2', async () => {
    render(
      <MemoryRouter>
        <CreatePracticeQuestionForm />
      </MemoryRouter>,
    )

    fireEvent.click(screen.getByRole('button', { name: /Soạn câu hỏi thủ công/i }))
    await waitFor(() => expect(screen.getByRole('option', { name: /CLO1/i })).toBeInTheDocument())

    fireEvent.change(screen.getByRole('combobox', { name: 'Chọn CLO cho câu hỏi' }), {
      target: { value: cloId },
    })
    fireEvent.change(screen.getByPlaceholderText('Tên ngắn gọn giúp nhận diện câu hỏi'), {
      target: { value: 'Tiêu đề hợp lệ' },
    })
    fireEvent.change(screen.getByPlaceholderText('Viết đầy đủ yêu cầu mà sinh viên cần trình bày...'), {
      target: { value: 'Nội dung câu hỏi hợp lệ' },
    })
    fireEvent.change(screen.getByPlaceholderText('Câu trả lời chuẩn mực dùng làm mốc chấm...'), {
      target: {
        value: 'Câu trả lời mẫu đủ 50 ký tự để kiểm tra biên nhỏ hơn 0.01 và sai số 1e-9.',
      },
    })
    fireEvent.click(screen.getByRole('button', { name: /Tiếp tục/i }))

    fireEvent.change(screen.getByPlaceholderText('Ví dụ: Rubric đánh giá kiến trúc'), {
      target: { value: 'Rubric chuẩn' },
    })
    const criteria = screen.getAllByPlaceholderText('Tên tiêu chí đánh giá')
    fireEvent.change(criteria[0], { target: { value: 'Tiêu chí 1' } })
    fireEvent.change(criteria[1], { target: { value: 'Tiêu chí 2' } })
    const scoreInputs = screen.getAllByLabelText('Điểm')

    fireEvent.change(scoreInputs[0], { target: { value: '1e-9' } })
    fireEvent.change(scoreInputs[1], { target: { value: '10' } })
    fireEvent.click(screen.getByRole('button', { name: 'Lưu thành bản nháp' }))

    expect(await screen.findByText('Điểm phải từ 0.01 đến 10.')).toBeInTheDocument()
    expect(questionService.createPracticeQuestion).not.toHaveBeenCalled()

    fireEvent.change(scoreInputs[0], { target: { value: '5' } })
    fireEvent.change(scoreInputs[1], { target: { value: '5.000000001' } })
    fireEvent.click(screen.getByRole('button', { name: 'Lưu thành bản nháp' }))

    expect(
      await screen.findByText('Điểm chỉ hỗ trợ tối đa 2 chữ số thập phân.'),
    ).toBeInTheDocument()
    expect(questionService.createPracticeQuestion).not.toHaveBeenCalled()
  })

  it('M3-3: handles null cloCode in editGeneratedDraft without throwing .trim() error and matches by cloId', async () => {
    window.scrollTo = vi.fn()
    vi.mocked(questionService.generateFromClo).mockResolvedValueOnce({
      courseId,
      courseCode: 'PRF192',
      generatedCount: 1,
      source: 'flm_api',
      questions: [
        {
          tempId: 'ai-null-clo',
          cloId,
          cloCode: null,
          title: 'Câu AI thiếu cloCode',
          content: 'Phân tích đệ quy đuôi và độ phức tạp không gian.',
          difficulty: 'medium',
          bloomLevel: 'Understand',
          source: 'flm_api',
          usageScope: 'practice',
          modelAnswer:
            'Đệ quy đuôi cho phép trình biên dịch tối ưu khung ngăn xếp xuống O(1) không gian phụ.',
          keyPoints: ['Tail recursion'],
          hasFollowUp: false,
          followUpPrompt: null,
          rubric: {
            name: 'Rubric AI',
            totalMaxScore: 10,
            criteria: [
              {
                criterionName: 'Nguyên lý',
                maxScore: 5,
                weight: 0.5,
                bloomLevel: 'Understand',
                description: '',
              },
              {
                criterionName: 'Độ phức tạp',
                maxScore: 5,
                weight: 0.5,
                bloomLevel: 'Understand',
                description: '',
              },
            ],
          },
        },
      ],
    })

    render(
      <MemoryRouter>
        <CreatePracticeQuestionForm />
      </MemoryRouter>,
    )

    fireEvent.click(screen.getByRole('button', { name: /Tạo bộ câu hỏi bằng AI/i }))
    await waitFor(() => expect(screen.getByRole('option', { name: /PRF192/i })).toBeInTheDocument())
    fireEvent.change(screen.getByLabelText('Chọn môn học'), { target: { value: courseId } })
    await waitFor(() => expect(courseCloService.list).toHaveBeenCalledWith(courseId))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Tạo bộ câu hỏi bằng AI' })).toBeEnabled())
    fireEvent.click(screen.getByRole('button', { name: 'Tạo bộ câu hỏi bằng AI' }))

    expect(await screen.findByText('Câu AI thiếu cloCode')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Chỉnh sửa trước khi lưu' }))

    await waitFor(() => {
      expect(screen.getByRole('combobox', { name: 'Chọn CLO cho câu hỏi' })).toHaveValue(cloId)
    })
    expect(screen.getByPlaceholderText('Tên ngắn gọn giúp nhận diện câu hỏi')).toHaveValue(
      'Câu AI thiếu cloCode',
    )
  })

  it('uploads image when pasting from clipboard in manual question creation mode', async () => {
    const pastedFile = new File(['png-bytes'], 'snip-chart.png', { type: 'image/png' })
    vi.mocked(questionService.uploadQuestionImage).mockResolvedValue({
      imageUrl: '/uploads/questions/202611/snip-chart.png',
      objectKey: 'questions/202611/snip-chart.png',
      fileName: 'snip-chart.png',
      contentType: 'image/png',
      sizeBytes: 512,
    })

    render(
      <MemoryRouter>
        <CreatePracticeQuestionForm />
      </MemoryRouter>,
    )

    fireEvent.click(screen.getByRole('button', { name: /Soạn câu hỏi thủ công/i }))
    await waitFor(() => expect(screen.getByRole('option', { name: /CLO1/i })).toBeInTheDocument())

    const contentField = screen.getByPlaceholderText(
      'Viết đầy đủ yêu cầu mà sinh viên cần trình bày...',
    )
    fireEvent.paste(contentField, {
      clipboardData: {
        getData: () => '',
        items: [{ kind: 'file', type: 'image/png', getAsFile: () => pastedFile }],
        files: [pastedFile],
      },
    })

    await waitFor(() =>
      expect(questionService.uploadQuestionImage).toHaveBeenCalledWith(pastedFile, ''),
    )
    expect(await screen.findByLabelText('Mô tả ảnh')).toBeInTheDocument()
  })

  it('ignores clipboard image paste when editing an AI-generated draft in CreatePracticeQuestionForm', async () => {
    const pastedFile = new File(['png-bytes'], 'ai-blocked.png', { type: 'image/png' })
    vi.mocked(questionService.generateFromClo).mockResolvedValue({
      courseId,
      courseCode: 'PRF192',
      source: 'flm_api',
      generatedCount: 1,
      questions: [
        {
          tempId: 'ai-paste-1',
          cloCode: 'CLO1',
          title: 'Câu AI chặn dán ảnh',
          content: 'Trình bày nguyên lý ngăn xếp.',
          difficulty: 'easy',
          bloomLevel: 'Understand',
          source: 'flm_api',
          usageScope: 'practice',
          modelAnswer:
            'Ngăn xếp hoạt động theo nguyên lý LIFO, phần tử đưa vào sau cùng sẽ được lấy ra trước tiên trong thời gian O(1).',
          keyPoints: ['LIFO'],
          hasFollowUp: false,
          followUpPrompt: null,
          rubric: {
            name: 'Rubric AI',
            totalMaxScore: 10,
            criteria: [
              {
                criterionName: 'Nguyên lý',
                maxScore: 5,
                weight: 0.5,
                bloomLevel: 'Understand',
                description: '',
              },
              {
                criterionName: 'Ứng dụng',
                maxScore: 5,
                weight: 0.5,
                bloomLevel: 'Understand',
                description: '',
              },
            ],
          },
        },
      ],
    })

    render(
      <MemoryRouter>
        <CreatePracticeQuestionForm />
      </MemoryRouter>,
    )

    fireEvent.click(screen.getByRole('button', { name: /Tạo bộ câu hỏi bằng AI/i }))
    await waitFor(() => expect(screen.getByRole('option', { name: /PRF192/i })).toBeInTheDocument())
    fireEvent.change(screen.getByLabelText('Chọn môn học'), { target: { value: courseId } })
    await waitFor(() => expect(screen.getByRole('button', { name: 'Tạo bộ câu hỏi bằng AI' })).toBeEnabled())
    fireEvent.click(screen.getByRole('button', { name: 'Tạo bộ câu hỏi bằng AI' }))
    expect(await screen.findByText('Câu AI chặn dán ảnh')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Chỉnh sửa trước khi lưu' }))

    const contentField = await screen.findByPlaceholderText(
      'Viết đầy đủ yêu cầu mà sinh viên cần trình bày...',
    )
    fireEvent.paste(contentField, {
      clipboardData: {
        getData: () => '',
        items: [{ kind: 'file', type: 'image/png', getAsFile: () => pastedFile }],
        files: [pastedFile],
      },
    })
    expect(questionService.uploadQuestionImage).not.toHaveBeenCalled()
  })

  it('Wave 2C: uses canonical ROUTE_PATHS.lecturer.questionBank instead of legacy /question-bank for links and redirect', async () => {
    function LocationProbe() {
      const loc = useLocation()
      return <div data-testid="location-probe">{loc.pathname}</div>
    }

    const { unmount } = render(
      <MemoryRouter initialEntries={['/lecturer/question-bank/create']}>
        <CreatePracticeQuestionForm />
      </MemoryRouter>,
    )
    const backLink = screen.getByRole('link', { name: /Quay lại ngân hàng đề/i })
    expect(backLink).toHaveAttribute('href', ROUTE_PATHS.lecturer.questionBank)
    unmount()

    render(
      <MemoryRouter initialEntries={['/lecturer/question-bank/create']}>
        <Routes>
          <Route path="/lecturer/question-bank/create" element={<CreateQuestionPage />} />
          <Route path={ROUTE_PATHS.lecturer.questionBank} element={<LocationProbe />} />
        </Routes>
      </MemoryRouter>,
    )
    expect(await screen.findByTestId('location-probe')).toHaveTextContent(
      ROUTE_PATHS.lecturer.questionBank,
    )
  })

  it('publishes manual practice questions directly via batchApprove for DepartmentHead without self-approval deadlock', async () => {
    authRole = 'DepartmentHead'
    const onCreated = vi.fn()
    render(<><ToastHost /><MemoryRouter><CreatePracticeQuestionForm onCreated={onCreated} /></MemoryRouter></>)

    fireEvent.click(screen.getByRole('button', { name: /Soạn câu hỏi thủ công/i }))
    await waitFor(() => expect(courseCloService.getManagedCourses).toHaveBeenCalled())
    await waitFor(() => expect(screen.getByRole('option', { name: /CLO1/i })).toBeInTheDocument())

    fireEvent.change(screen.getByPlaceholderText('Tên ngắn gọn giúp nhận diện câu hỏi'), {
      target: { value: 'Kiến trúc phân tầng' },
    })
    fireEvent.change(screen.getByPlaceholderText('Viết đầy đủ yêu cầu mà sinh viên cần trình bày...'), {
      target: { value: 'Trình bày ưu nhược điểm của Clean Architecture trong hệ thống .NET 8.' },
    })
    fireEvent.change(screen.getByPlaceholderText('Câu trả lời chuẩn mực dùng làm mốc chấm...'), {
      target: {
        value:
          'Clean Architecture tách biệt nghiệp vụ lõi Domain khỏi hạ tầng dữ liệu và giao diện, giúp kiểm thử độc lập và bảo trì dài hạn.',
      },
    })

    fireEvent.change(screen.getByRole('combobox', { name: 'Chọn CLO cho câu hỏi' }), {
      target: { value: cloId },
    })
    fireEvent.click(screen.getByRole('button', { name: /Tiếp tục/i }))
    fireEvent.change(await screen.findByPlaceholderText('Ví dụ: Rubric đánh giá kiến trúc'), {
      target: { value: 'Rubric Clean Architecture' },
    })
    const criterionInputs = screen.getAllByPlaceholderText('Tên tiêu chí đánh giá')
    fireEvent.change(criterionInputs[0], { target: { value: 'Đúng nguyên lý tách tầng' } })
    fireEvent.change(criterionInputs[1], { target: { value: 'Ví dụ thực tế rõ ràng' } })

    fireEvent.click(screen.getByRole('button', { name: /Lưu vào kho luyện tập/i }))

    await waitFor(() =>
      expect(questionService.batchApprove).toHaveBeenCalledWith(
        expect.objectContaining({
          courseId,
          questions: [
            expect.objectContaining({
              title: 'Kiến trúc phân tầng',
              usageScope: 'practice',
              cloId,
              source: 'manual',
            }),
          ],
        }),
      ),
    )
    expect(questionService.createPracticeQuestion).not.toHaveBeenCalled()
    expect(onCreated).toHaveBeenCalledWith('approved-q-1')
    expect(screen.queryByRole('button', { name: /Gửi Trưởng Bộ môn duyệt/i })).not.toBeInTheDocument()
    expect(await screen.findByText(/Đã lưu và duyệt thẳng câu hỏi vào kho luyện tập/i)).toBeInTheDocument()
  })

  it('publishes AI-generated practice questions directly via batchApprove for DepartmentHead', async () => {
    authRole = 'DepartmentHead'
    vi.mocked(questionService.generateFromClo).mockResolvedValue({
      courseId,
      courseCode: 'PRF192',
      source: 'flm_api',
      generatedCount: 1,
      questions: [
        {
          tempId: 'ai-dh-1',
          cloCode: 'CLO1',
          title: 'Phân tích độ phức tạp tìm kiếm nhị phân',
          content: 'Giải thích tại sao tìm kiếm nhị phân có độ phức tạp O(log n).',
          modelAnswer:
            'Mỗi bước so sánh loại bỏ một nửa không gian tìm kiếm, nên số bước tối đa tỉ lệ với log2(n) khi mảng đã sắp xếp.',
          keyPoints: ['Chia đôi', 'O(log n)'],
          difficulty: 'medium',
          bloomLevel: 'Understand',
          source: 'flm_api',
          usageScope: 'practice',
          hasFollowUp: false,
          followUpPrompt: null,
          rubric: {
            name: 'Barem tìm kiếm nhị phân',
            totalMaxScore: 10,
            criteria: [
              { criterionName: 'Giải thích cơ chế chia đôi', description: '', maxScore: 5, weight: 0.5, bloomLevel: 'Understand', orderIndex: 1 },
              { criterionName: 'Chứng minh O(log n)', description: '', maxScore: 5, weight: 0.5, bloomLevel: 'Understand', orderIndex: 2 },
            ],
          },
        },
      ],
    })

    render(<MemoryRouter><CreatePracticeQuestionForm /></MemoryRouter>)

    fireEvent.click(screen.getByRole('button', { name: /Tạo bộ câu hỏi bằng AI/i }))
    await waitFor(() => expect(screen.getByRole('option', { name: /PRF192/i })).toBeInTheDocument())
    fireEvent.change(screen.getByLabelText('Chọn môn học'), { target: { value: courseId } })
    await waitFor(() => expect(screen.getByRole('button', { name: 'Tạo bộ câu hỏi bằng AI' })).toBeEnabled())
    fireEvent.click(screen.getByRole('button', { name: 'Tạo bộ câu hỏi bằng AI' }))

    expect(await screen.findByText('Phân tích độ phức tạp tìm kiếm nhị phân')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Lưu 1 câu vào kho/i }))

    await waitFor(() =>
      expect(questionService.batchApprove).toHaveBeenCalledWith(
        expect.objectContaining({
          courseId,
          questions: [
            expect.objectContaining({
              title: 'Phân tích độ phức tạp tìm kiếm nhị phân',
              usageScope: 'practice',
              cloId,
              source: 'flm_api',
            }),
          ],
        }),
      ),
    )
    expect(questionService.createPracticeQuestion).not.toHaveBeenCalled()
    expect(
      await screen.findByText(/Đã lưu và duyệt thẳng 1\/1 câu hỏi AI vào ngân hàng luyện tập/i),
    ).toBeInTheDocument()
  })

  it('falls back to getLecturerCourses when getManagedCourses fails and keeps AI drafts unsaved when batchApprove fails', async () => {
    authRole = 'DepartmentHead'
    vi.mocked(courseCloService.getManagedCourses).mockRejectedValue(new Error('Network error'))
    vi.mocked(questionService.batchApprove).mockRejectedValue(new Error('403 FORBIDDEN'))
    vi.mocked(questionService.generateFromClo).mockResolvedValue({
      courseId,
      courseCode: 'PRF192',
      source: 'flm_api',
      generatedCount: 2,
      questions: [
        {
          tempId: 'ai-fail-1',
          cloCode: 'CLO1',
          title: 'Câu AI lỗi 1',
          content: 'Nội dung câu 1 đủ chi tiết.',
          modelAnswer:
            'Đáp án mẫu đủ năm mươi ký tự để vượt qua kiểm tra hợp lệ trước khi gọi batchApprove.',
          keyPoints: ['Ý 1'],
          difficulty: 'easy',
          bloomLevel: 'Understand',
          source: 'flm_api',
          usageScope: 'practice',
          hasFollowUp: false,
          followUpPrompt: null,
          rubric: {
            name: 'Barem 1',
            totalMaxScore: 10,
            criteria: [
              { criterionName: 'Tiêu chí 1', description: '', maxScore: 5, weight: 0.5, bloomLevel: 'Understand', orderIndex: 1 },
              { criterionName: 'Tiêu chí 2', description: '', maxScore: 5, weight: 0.5, bloomLevel: 'Understand', orderIndex: 2 },
            ],
          },
        },
        {
          tempId: 'ai-fail-2',
          cloCode: 'CLO1',
          title: 'Câu AI lỗi 2',
          content: 'Nội dung câu 2 đủ chi tiết.',
          modelAnswer:
            'Đáp án mẫu số hai đủ năm mươi ký tự để vượt qua kiểm tra hợp lệ trước khi gọi batchApprove.',
          keyPoints: ['Ý 2'],
          difficulty: 'medium',
          bloomLevel: 'Understand',
          source: 'flm_api',
          usageScope: 'practice',
          hasFollowUp: false,
          followUpPrompt: null,
          rubric: {
            name: 'Barem 2',
            totalMaxScore: 10,
            criteria: [
              { criterionName: 'Tiêu chí 1', description: '', maxScore: 5, weight: 0.5, bloomLevel: 'Understand', orderIndex: 1 },
              { criterionName: 'Tiêu chí 2', description: '', maxScore: 5, weight: 0.5, bloomLevel: 'Understand', orderIndex: 2 },
            ],
          },
        },
      ],
    })

    render(<MemoryRouter><CreatePracticeQuestionForm /></MemoryRouter>)

    fireEvent.click(screen.getByRole('button', { name: /Tạo bộ câu hỏi bằng AI/i }))
    await waitFor(() => expect(courseService.getLecturerCourses).toHaveBeenCalled())
    await waitFor(() => expect(screen.getByRole('option', { name: /PRF192/i })).toBeInTheDocument())
    fireEvent.change(screen.getByLabelText('Chọn môn học'), { target: { value: courseId } })
    await waitFor(() => expect(screen.getByRole('button', { name: 'Tạo bộ câu hỏi bằng AI' })).toBeEnabled())
    fireEvent.click(screen.getByRole('button', { name: 'Tạo bộ câu hỏi bằng AI' }))

    expect(await screen.findByText('Câu AI lỗi 1')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Lưu 2 câu vào kho/i }))

    await waitFor(() => expect(questionService.batchApprove).toHaveBeenCalledTimes(1))
    expect(screen.queryByText(/Đã lưu và duyệt thẳng/i)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Lưu 2 câu vào kho/i })).toBeEnabled()
  })
})
