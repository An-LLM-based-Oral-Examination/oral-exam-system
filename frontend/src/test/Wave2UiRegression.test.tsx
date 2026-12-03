import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MockExamPage } from '@/pages/student/MockExamPage'
import { PracticeSessionPage } from '@/pages/student/PracticeSessionPage'
import { courseService } from '@/services/course.service'
import { mockExamService } from '@/services/mockExam.service'
import { savePracticeRuntime, removePracticeRuntime } from '@/utils/practiceSessionStorage'

vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({
    user: { id: 'student-w2', role: 'Student', fullName: 'SV Wave 2', mustChangePassword: false },
    isAuthenticated: true,
    isLoading: false,
  }),
}))

vi.mock('@/hooks/useSignalR', () => ({
  useSignalR: () => ({
    status: 'connected',
    isConnected: true,
    gradingResults: [],
    gradingErrors: [],
    reconnectVersion: 0,
  }),
}))

vi.mock('@/hooks/useAudioRecorder', () => ({
  useAudioRecorder: () => ({
    isRecording: false,
    error: null,
    micIssue: null,
    connectionState: 'idle',
    activeDeviceLabel: '',
    startRecording: vi.fn(),
    stopRecording: vi.fn(),
    cancelRecording: vi.fn(),
    reconnectMicrophone: vi.fn(),
    clearError: vi.fn(),
  }),
}))

vi.mock('@/pages/student/MockExamHeroThreeScene', () => ({
  MockExamHeroThreeScene: () => null,
}))

vi.mock('@/services/course.service', () => ({
  courseService: {
    getEnrolledCourses: vi.fn(),
  },
}))

vi.mock('@/services/mockExam.service', () => ({
  mockExamService: {
    getQuota: vi.fn(),
    getHistory: vi.fn(),
    startSession: vi.fn(),
    getHistoryDetail: vi.fn(),
  },
  getMockExamErrorDetail: (_e: unknown, fallback: string) => fallback,
  getMockExamErrorStatus: () => null,
}))

afterEach(() => {
  cleanup()
  removePracticeRuntime('sess-w2')
  vi.restoreAllMocks()
})

describe('Wave 2 UI/UX regressions', () => {
  it('renders MockExamPage quota badge 3/3 with shrink-0 whitespace-nowrap on page 1', async () => {
    vi.mocked(courseService.getEnrolledCourses).mockResolvedValue([
      {
        id: 'c-ent001',
        code: 'ENT001',
        name: 'Tiếng Anh Dự bị 1',
        credits: 3,
        transcriptBufferSeconds: 60,
        maxFollowUpQuestions: 2,
        hasFollowUp: true,
        examInputMode: 'VoiceWithTranscriptEdit',
        isActive: true,
      },
    ])
    vi.mocked(mockExamService.getQuota).mockResolvedValue({
      studentId: 'student-w2',
      courseId: 'c-ent001',
      quotaDate: '2026-12-03',
      usedCount: 0,
      remainingCount: 3,
      maxDailyQuota: 3,
      canStartExam: true,
    })
    vi.mocked(mockExamService.getHistory).mockResolvedValue({
      items: [],
      pageIndex: 1,
      pageSize: 4,
      totalCount: 0,
      totalPages: 0,
    })

    render(
      <MemoryRouter>
        <MockExamPage />
      </MemoryRouter>,
    )

    const quotaBadge = await screen.findByText('3/3')
    expect(quotaBadge).toHaveClass('shrink-0', 'whitespace-nowrap')
  })

  it('renders PracticeSessionPage Q1 CLO & difficulty badges without nested <main> tags', async () => {
    savePracticeRuntime({
      version: 1,
      sessionId: 'sess-w2',
      studentId: 'student-w2',
      transcriptBufferSeconds: 60,
      config: {
        courseId: 'course-1',
        courseCode: 'PRN231',
        courseName: 'Web API .NET',
        mode: 'PER_QUESTION',
        selectedDifficulties: ['medium'],
        questionCount: null,
        microphoneName: 'Default Mic',
      },
      questions: [
        {
          questionId: 'q-1',
          content: 'Trình bày vòng đời Dependency Injection trong ASP.NET Core.',
          difficulty: 'medium',
          cloCode: 'CLO2',
          rubricCriteria: ['Phân biệt Singleton/Scoped/Transient'],
        },
      ],
      drafts: [],
      currentQuestionIndex: 0,
      mainQuestionsCompleted: 0,
      questionDifficulties: { 'q-1': 'medium' },
      activeFollowUp: null,
      pendingSubmission: null,
      pendingAnswerId: null,
      resolvedAnswer: null,
      submittedAnswerIdsByQuestion: {},
      fullSessionSubmitted: false,
      draftAnswerText: '',
      draftAnswerMode: 'voice',
      showBuffer: false,
      bufferDeadlineTimestamp: null,
    })

    const { container } = render(
      <MemoryRouter initialEntries={['/practice/session?session=sess-w2']}>
        <main id="outer-portal-main">
          <PracticeSessionPage />
        </main>
      </MemoryRouter>,
    )

    expect(await screen.findByText('CLO2')).toBeInTheDocument()
    expect(screen.getByText('Trung bình')).toBeInTheDocument()
    expect(container.querySelectorAll('main')).toHaveLength(1)
  })
})
