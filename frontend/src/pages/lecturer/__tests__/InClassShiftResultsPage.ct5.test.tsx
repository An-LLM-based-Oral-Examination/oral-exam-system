import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { InClassShiftResultsPage } from '../InClassShiftResultsPage'
import { inClassShiftService } from '@/services/inClassShift.service'

vi.mock('@/services/signalr.service', () => ({
  createInClassShiftHubConnection: () => ({
    on: vi.fn(),
    off: vi.fn(),
    onreconnected: vi.fn(),
    onclose: vi.fn(),
    start: vi.fn().mockResolvedValue(undefined),
    stop: vi.fn().mockResolvedValue(undefined),
    invoke: vi.fn().mockResolvedValue(undefined),
  }),
}))

vi.mock('@/services/inClassShift.service', () => ({
  inClassShiftService: {
    getShift: vi.fn(),
    listSubmissions: vi.fn(),
    listSecurityAlerts: vi.fn(),
    gradeAnswer: vi.fn(),
    gradeExam: vi.fn(),
    finalizeGrades: vi.fn(),
    exportShiftGrades: vi.fn(),
  },
}))

describe('InClassShiftResultsPage CT-5 Multi-Item & Modality badges', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(inClassShiftService.listSecurityAlerts).mockResolvedValue([])
  })

  afterEach(() => {
    cleanup()
  })

  it('renders multi-item tabs (Câu 1.1, Câu 1.2), item prompt text, QuestionTypeName, and InputModality badge', async () => {
    vi.mocked(inClassShiftService.getShift).mockResolvedValue({
      id: 'shift-ent-res-1',
      classId: 'cls-ent',
      className: 'ENT104 - SE1801',
      courseCode: 'ENT104',
      title: 'English Mid-Term Results',
      description: '',
      status: 'CLOSED',
      isLocked: false,
      startTime: '2026-12-30T08:00:00Z',
      endTime: '2026-12-30T09:00:00Z',
      durationMinutes: 60,
      examDurationMinutes: 25,
      questionCount: 2,
      hasFollowUp: false,
      maxFollowUpQuestions: 0,
      isAutoPublishGrades: false,
      questionPoolMode: 'QUESTION_TYPES',
      selectedDifficulties: ['easy', 'medium'],
      selectedCloIds: [],
      passwordRotationSeconds: 300,
      gracePeriodSeconds: 45,
      joinedCount: 1,
      submittedCount: 1,
      createdAt: '2026-12-30T07:50:00Z',
    })

    const studentSubmission = {
      id: 'stu-ent-1',
      shiftId: 'shift-ent-res-1',
      studentId: 'stu-ent-1',
      studentCode: 'SE180123',
      studentName: 'Lê Minh Anh',
      status: 'GRADED' as const,
      aiScore: 8.2,
      finalScore: 8.2,
      overridden: false,
      answers: [
        {
          answerId: 'ans-listen-1',
          questionId: 'q-listen-1',
          questionItemId: 'item-1',
          questionItemOrderIndex: 1,
          questionItemPromptText: 'Where does the meeting take place?',
          inputModality: 'VOICE' as const,
          questionTypeName: 'Part 2.2: Listening',
          archetypeCode: 'STIMULUS_MULTI_ORAL',
          orderIndex: 1,
          mainOrderIndex: 1,
          title: 'Listening Track 1',
          content: 'Listen to the announcement.',
          status: 'GRADED' as const,
          transcript: 'In conference room B.',
          aiScore: 8.0,
        },
        {
          answerId: 'ans-listen-2',
          questionId: 'q-listen-1',
          questionItemId: 'item-2',
          questionItemOrderIndex: 2,
          questionItemPromptText: 'What time will it start?',
          inputModality: 'VOICE' as const,
          questionTypeName: 'Part 2.2: Listening',
          archetypeCode: 'STIMULUS_MULTI_ORAL',
          orderIndex: 2,
          mainOrderIndex: 1,
          title: 'Listening Track 1',
          content: 'Listen to the announcement.',
          status: 'GRADED' as const,
          transcript: 'At 2 PM.',
          aiScore: 9.0,
        },
        {
          answerId: 'ans-writing-1',
          questionId: 'q-writing-1',
          inputModality: 'TEXT' as const,
          questionTypeName: 'Part 3: Writing',
          archetypeCode: 'TEXT_WRITING',
          orderIndex: 3,
          mainOrderIndex: 2,
          title: 'Remote Work Essay',
          content: 'Discuss the pros and cons of remote work.',
          status: 'GRADED' as const,
          transcript: 'Remote work offers flexibility and saves commute time.',
          aiScore: 7.5,
        },
      ],
      joinedAt: '2026-12-30T08:05:00Z',
      submittedAt: '2026-12-30T08:25:00Z',
    }

    vi.mocked(inClassShiftService.listSubmissions).mockResolvedValue([studentSubmission])
    vi.mocked(inClassShiftService.gradeAnswer).mockResolvedValue(studentSubmission)

    render(
      <MemoryRouter initialEntries={['/lecturer/classes/cls-ent/shifts/shift-ent-res-1/results']}>
        <Routes>
          <Route
            path="/lecturer/classes/:classId/shifts/:shiftId/results"
            element={<InClassShiftResultsPage />}
          />
        </Routes>
      </MemoryRouter>,
    )

    expect(await screen.findByText('Lê Minh Anh')).toBeInTheDocument()
    fireEvent.click(screen.getByText('Lê Minh Anh'))

    expect(await screen.findByRole('tab', { name: 'Câu 1.1' })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'Câu 1.2' })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'Câu 2' })).toBeInTheDocument()

    expect(screen.getByText('Part 2.2: Listening')).toBeInTheDocument()
    expect(screen.getByText('Giọng nói (Voice)')).toBeInTheDocument()
    expect(screen.getByText('Where does the meeting take place?')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('tab', { name: 'Câu 1.2' }))
    expect(screen.getByText('What time will it start?')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('tab', { name: 'Câu 2' }))
    expect(screen.getByText('Part 3: Writing')).toBeInTheDocument()
    expect(screen.getByText('Văn bản (Text)')).toBeInTheDocument()

    // Chấm tay riêng Câu 2
    fireEvent.click(screen.getByRole('button', { name: /Chỉnh điểm câu này/i }))
    fireEvent.change(await screen.findByLabelText(/Điểm câu này/i), { target: { value: '8.5' } })
    fireEvent.change(screen.getByLabelText(/Nhận xét \/ lý do hậu kiểm/i), {
      target: { value: 'Lập luận mạch lạc.' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Lưu điểm câu này' }))

    await waitFor(() => {
      expect(inClassShiftService.gradeAnswer).toHaveBeenCalledWith(
        'shift-ent-res-1',
        'stu-ent-1',
        'ans-writing-1',
        { lecturerScore: 8.5, lecturerComment: 'Lập luận mạch lạc.' },
      )
    })
  })
})
