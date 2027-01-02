import { PageRefreshAction, PageRefreshProvider } from '@/components/common/PageRefresh'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PracticePage } from '../PracticePage'
import { courseService } from '@/services/course.service'
import { practiceService } from '@/services/practice.service'

vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({
    user: {
      id: '00000000-0000-4000-8000-000000000002',
      fullName: 'Sinh viên Test',
      email: 'sv@fpt.edu.vn',
      role: 'student',
    },
  }),
}))

vi.mock('@/hooks/useMicrophoneCheck', () => ({
  useMicrophoneCheck: () => ({
    deviceState: 'ready',
    deviceNames: ['Default Mic'],
    selectedDeviceId: 'default',
    error: null,
    isTesting: false,
    volumeLevel: 0,
    recheck: vi.fn(),
    startTest: vi.fn(),
    stopTest: vi.fn(),
    selectDevice: vi.fn(),
  }),
}))

vi.mock('@/components/common/MicrophoneCheckPanel', () => ({
  MicrophoneCheckPanel: () => <div data-testid="mic-check-panel" />,
}))

vi.mock('@/services/course.service', () => ({
  courseService: {
    getEnrolledCourses: vi.fn(),
  },
}))

vi.mock('@/services/practice.service', () => ({
  practiceService: {
    getRuntimeConfig: vi.fn(),
    getStudentHistory: vi.fn(),
    startSession: vi.fn(),
    getSession: vi.fn(),
  },
}))

vi.mock('@/services/speech.service', () => ({
  getTtsVoiceForCourse: () => 'vi-VN-HoaiMyNeural',
  isEnglishCourse: () => false,
  isSpeechPlaybackCancellation: () => false,
  playNaturalSpeech: vi.fn().mockResolvedValue(undefined),
  stopSpeechPlayback: vi.fn(),
}))

describe('PracticePage — Dynamic Runtime Config Bounds (M1-3)', () => {
  beforeEach(() => {
    vi.mocked(practiceService.getRuntimeConfig).mockResolvedValue({
      minMixedPracticeQuestions: 4,
      maxMixedPracticeQuestions: 15,
      maxPracticeQuestionsPerSession: 20,
      maxPracticeFollowUpQuestions: 2,
      sessionInactivityTimeoutMinutes: 5,
      transcriptBufferSeconds: 60,
      courseId: '11111111-1111-4111-8111-111111111111',
    })
    vi.mocked(courseService.getEnrolledCourses).mockResolvedValue([
      {
        id: '11111111-1111-4111-8111-111111111111',
        code: 'PRN231',
        name: 'Building Cross-Platform Back-End Application With .NET',
        credits: 3,
        transcriptBufferSeconds: 60,
        maxFollowUpQuestions: 2,
        hasFollowUp: true,
        examInputMode: 'VoiceWithTranscriptEdit',
        isActive: true,
      },
    ])
    vi.mocked(practiceService.getStudentHistory).mockResolvedValue([])
  })

  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  it('loads dynamic min/max mixed question bounds from getRuntimeConfig and updates UI controls', async () => {
    render(
      <MemoryRouter>
        <PracticePage />
      </MemoryRouter>,
    )

    expect(await screen.findByText(/4–15 câu · Không có câu hỏi phụ/i)).toBeInTheDocument()
    const fullModeRadio = screen.getByRole('radio', { name: /Luyện trọn gói/i })
    fullModeRadio.click()

    const slider = await screen.findByRole('slider', {
      name: 'Chọn số câu hỏi từ 4 đến 15',
    })
    expect(slider).toHaveAttribute('min', '4')
    expect(slider).toHaveAttribute('max', '15')
    expect(screen.getByText('4 câu')).toBeInTheDocument()
    expect(screen.getByText('15 câu')).toBeInTheDocument()
  })

  it('falls back safely to 3–10 bounds when getRuntimeConfig fails', async () => {
    vi.mocked(practiceService.getRuntimeConfig).mockRejectedValue(new Error('Network error'))

    render(
      <MemoryRouter>
        <PracticePage />
      </MemoryRouter>,
    )

    await waitFor(() => {
      expect(practiceService.getRuntimeConfig).toHaveBeenCalled()
    })
    expect(await screen.findByText(/3–10 câu · Không có câu hỏi phụ/i)).toBeInTheDocument()
  })

  it('M1-3: clamps questionCount back to 3..10 when falling back after switching from a course with max > 10', async () => {
    const courseAId = '11111111-1111-4111-8111-111111111111'
    const courseBId = '22222222-2222-4222-8222-222222222222'
    vi.mocked(courseService.getEnrolledCourses).mockResolvedValue([
      {
        id: courseAId,
        code: 'PRN231',
        name: 'Building Cross-Platform Back-End Application With .NET',
        credits: 3,
        transcriptBufferSeconds: 60,
        maxFollowUpQuestions: 2,
        hasFollowUp: true,
        examInputMode: 'VoiceWithTranscriptEdit',
        isActive: true,
      },
      {
        id: courseBId,
        code: 'SWT301',
        name: 'Software Testing',
        credits: 3,
        transcriptBufferSeconds: 60,
        maxFollowUpQuestions: 2,
        hasFollowUp: true,
        examInputMode: 'VoiceWithTranscriptEdit',
        isActive: true,
      },
    ])
    vi.mocked(practiceService.getRuntimeConfig).mockImplementation(async (courseId?: string) => {
      if (courseId === courseBId) {
        throw new Error('Network error')
      }
      return {
        minMixedPracticeQuestions: 4,
        maxMixedPracticeQuestions: 20,
        maxPracticeQuestionsPerSession: 20,
        maxPracticeFollowUpQuestions: 2,
        sessionInactivityTimeoutMinutes: 5,
        transcriptBufferSeconds: 60,
        courseId: courseId ?? null,
      }
    })

    render(
      <MemoryRouter>
        <PracticePage />
      </MemoryRouter>,
    )

    expect(await screen.findByText(/4–20 câu · Không có câu hỏi phụ/i)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('radio', { name: /Luyện trọn gói/i }))

    const slider = await screen.findByRole('slider', {
      name: 'Chọn số câu hỏi từ 4 đến 20',
    })
    fireEvent.change(slider, { target: { value: '18' } })
    expect(screen.getByText(/18 câu hỏi · khoảng/i)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Chọn môn học' }))
    fireEvent.click(await screen.findByRole('option', { name: 'SWT301 · Software Testing' }))

    expect(await screen.findByText(/3–10 câu · Không có câu hỏi phụ/i)).toBeInTheDocument()
    const fallbackSlider = await screen.findByRole('slider', {
      name: 'Chọn số câu hỏi từ 3 đến 10',
    })
    expect(fallbackSlider).toHaveAttribute('max', '10')
    expect(fallbackSlider).toHaveValue('10')
    expect(screen.getByText(/10 câu hỏi · khoảng/i)).toBeInTheDocument()
  })

  it('refreshes both failed sections with a single action', async () => {
    vi.mocked(courseService.getEnrolledCourses).mockRejectedValueOnce(new Error('offline'))
    vi.mocked(practiceService.getStudentHistory).mockRejectedValueOnce(new Error('offline'))
    render(
      <MemoryRouter>
        <PageRefreshProvider>
          <PageRefreshAction />
          <PracticePage />
        </PageRefreshProvider>
      </MemoryRouter>,
    )
    expect(await screen.findByText('Chưa thể hiển thị môn học')).toBeVisible()
    expect(screen.getByText('Chưa thể hiển thị lịch sử')).toBeVisible()
    fireEvent.click(await screen.findByRole('button', { name: 'Làm mới' }))
    expect(await screen.findByRole('button', { name: 'Chọn môn học' })).toBeVisible()
    expect(screen.queryByText('Chưa thể hiển thị lịch sử')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Làm mới' })).toBeNull()
  })

  it('retries failed courses without reloading practice history', async () => {
    vi.mocked(courseService.getEnrolledCourses).mockRejectedValueOnce(new Error('Network Error'))

    render(
      <MemoryRouter>
        <PageRefreshProvider>
          <PageRefreshAction />
          <PracticePage />
        </PageRefreshProvider>
      </MemoryRouter>,
    )

    expect(await screen.findByText('Chưa thể hiển thị môn học')).toBeInTheDocument()
    expect(screen.queryByText('Chưa có môn để luyện tập.')).not.toBeInTheDocument()
    const historyCalls = vi.mocked(practiceService.getStudentHistory).mock.calls.length
    fireEvent.click(await screen.findByRole('button', { name: 'Làm mới' }))
    expect(await screen.findByRole('button', { name: 'Chọn môn học' })).toBeVisible()
    expect(practiceService.getStudentHistory).toHaveBeenCalledTimes(historyCalls)
    expect(screen.queryByText('Chưa thể hiển thị môn học')).toBeNull()
  })

  it('allows clearing numeric count input via Backspace', async () => {
    vi.mocked(practiceService.getRuntimeConfig).mockResolvedValue({
      minMixedPracticeQuestions: 3,
      maxMixedPracticeQuestions: 10,
      maxPracticeQuestionsPerSession: 20,
      maxPracticeFollowUpQuestions: 2,
      sessionInactivityTimeoutMinutes: 5,
      transcriptBufferSeconds: 60,
      courseId: '11111111-1111-4111-8111-111111111111',
    })
    render(
      <MemoryRouter>
        <PracticePage />
      </MemoryRouter>,
    )

    expect(await screen.findByRole('button', { name: 'Chọn môn học' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('radio', { name: /Luyện trọn gói/i }))

    const countInput = screen.getByLabelText(/Số câu hỏi luyện trọn gói/i) as HTMLInputElement
    fireEvent.change(countInput, { target: { value: '' } })
    expect(countInput.value).toBe('')
    fireEvent.change(countInput, { target: { value: '8' } })
    expect(countInput.value).toBe('8')
    expect(screen.getByText(/8 câu hỏi · khoảng 24 phút/i)).toBeInTheDocument()
  })

  it('keeps only the 2 standard practice modes on /practice while still showing historical live_voice sessions safely', async () => {
    vi.mocked(practiceService.getRuntimeConfig).mockResolvedValue({
      minMixedPracticeQuestions: 3,
      maxMixedPracticeQuestions: 10,
      maxPracticeQuestionsPerSession: 10,
      maxPracticeFollowUpQuestions: 2,
      sessionInactivityTimeoutMinutes: 5,
      transcriptBufferSeconds: 60,
      courseId: '11111111-1111-4111-8111-111111111111',
      liveEnabled: true,
      liveMaxSessionsPerCoursePerDay: 3,
      liveRemainingSessionsTodayForCourse: 2,
      liveMaxDurationSeconds: 300,
      liveIdleTimeoutSeconds: 45,
      liveMaxOffTopicStrikes: 2,
    })
    vi.mocked(practiceService.getStudentHistory).mockResolvedValue([
      {
        sessionId: '33333333-3333-4333-8333-333333333333',
        courseId: '11111111-1111-4111-8111-111111111111',
        courseCode: 'PRN231',
        courseName: 'Building Cross-Platform Back-End Application With .NET',
        practiceMode: 'live_voice',
        status: 'completed',
        totalQuestions: 0,
        answeredQuestions: 0,
        averageScore: null,
        liveDurationSeconds: 125,
        liveTerminationReason: 'completed_by_student',
        hasLiveSummary: true,
        startedAt: '2026-12-10T02:00:00Z',
        endedAt: '2026-12-10T02:02:05Z',
      },
      {
        sessionId: '44444444-4444-4444-8444-444444444444',
        courseId: '11111111-1111-4111-8111-111111111111',
        courseCode: 'PRN231',
        courseName: 'Guard Terminated Session',
        practiceMode: 'live_voice',
        status: 'completed',
        totalQuestions: 0,
        answeredQuestions: 0,
        averageScore: null,
        liveDurationSeconds: 45,
        liveTerminationReason: 'off_topic_terminated',
        hasLiveSummary: true,
        startedAt: '2026-12-10T01:00:00Z',
        endedAt: '2026-12-10T01:00:45Z',
      },
      {
        sessionId: '55555555-5555-4555-8555-555555555555',
        courseId: '11111111-1111-4111-8111-111111111111',
        courseCode: 'PRN231',
        courseName: 'Abandoned Live Session',
        practiceMode: 'live_voice',
        status: 'abandoned',
        totalQuestions: 0,
        answeredQuestions: 0,
        averageScore: null,
        liveDurationSeconds: 10,
        liveTerminationReason: 'aborted',
        hasLiveSummary: false,
        startedAt: '2026-12-10T00:30:00Z',
        endedAt: '2026-12-10T00:30:10Z',
      },
    ])

    render(
      <MemoryRouter>
        <PracticePage />
      </MemoryRouter>,
    )

    expect(await screen.findByRole('radio', { name: /Luyện từng câu/i })).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: /Luyện trọn gói/i })).toBeInTheDocument()
    expect(screen.queryByRole('radio', { name: /Phỏng vấn trực tiếp|Trợ giảng AI Live/i })).not.toBeInTheDocument()
    expect(await screen.findByText('Đã tổng kết')).toBeInTheDocument()
    expect(screen.getByText('Kết thúc sớm')).toBeInTheDocument()
    expect(screen.getByText('Đã bỏ')).toBeInTheDocument()
    expect(screen.getByText('2p 05s')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Xem tổng kết/i })).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: /Xem chi tiết/i })).toHaveLength(2)
    expect(screen.queryByRole('button', { name: /Xem điểm/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /Tiếp tục/i })).not.toBeInTheDocument()
  })
})
