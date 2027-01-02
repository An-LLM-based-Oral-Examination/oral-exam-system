import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RouterProvider, createMemoryRouter } from 'react-router-dom'
import { InClassExamSessionPage } from '../InClassExamSessionPage'
import { inClassShiftService } from '@/services/inClassShift.service'
import {
  clearInClassExamDrafts,
  clearInClassExamSession,
  saveInClassExamSession,
} from '@/utils/inClassExamSessionStorage'
import type { InClassShift, StudentExamQuestion } from '@/types/inClassShift.types'

vi.mock('@/services/inClassShift.service', () => ({
  inClassShiftService: {
    getStudentShift: vi.fn(),
    resumeStudentShift: vi.fn(),
    listStudentResults: vi.fn(),
    submitStudentAnswer: vi.fn(),
    requestNextFollowUp: vi.fn(),
    finishStudentExam: vi.fn(),
    reportSecurityEvent: vi.fn(),
  },
}))

vi.mock('@/hooks/useAudioRecorder', () => ({
  useAudioRecorder: () => ({
    isRecording: false,
    error: null,
    startRecording: vi.fn().mockResolvedValue(undefined),
    stopRecording: vi.fn().mockResolvedValue(new Blob([new Uint8Array(1024)], { type: 'audio/webm' })),
    cancelRecording: vi.fn(),
    clearError: vi.fn(),
  }),
}))

vi.mock('@/services/signalr.service', () => ({
  createInClassShiftHubConnection: () => ({
    on: vi.fn(),
    off: vi.fn(),
    onreconnected: vi.fn(),
    start: vi.fn().mockResolvedValue(undefined),
    stop: vi.fn().mockResolvedValue(undefined),
    invoke: vi.fn().mockResolvedValue(undefined),
  }),
}))

vi.mock('@/services/speech.service', () => ({
  getSpeechRecognitionLangForCourse: () => 'vi-VN',
  getTtsVoiceForCourse: () => 'vi-VN-HoaiMyNeural',
  playNaturalSpeech: vi.fn().mockResolvedValue(undefined),
  stopSpeechPlayback: vi.fn(),
  isSpeechPlaybackCancellation: () => false,
  transcribeSpeech: vi.fn(),
}))

const SHIFT_ID = 'shift-ct7-focus-1'

const QUESTIONS: StudentExamQuestion[] = [
  {
    questionId: 'q-ct7-1',
    title: 'CLO1 · Security Boundary',
    content: 'Phân biệt kiểm soát rời màn hình và tạm khóa bài thi trong lớp?',
  },
]

function buildShift(): InClassShift {
  return {
    id: SHIFT_ID,
    classId: 'cls-ct7',
    className: 'PRN231 - SE1801',
    courseCode: 'PRN231',
    title: 'Ca kiểm tra CT-7',
    description: '',
    status: 'ACTIVE',
    isLocked: false,
    startTime: '2026-12-28T07:00:00Z',
    endTime: '2026-12-28T09:00:00Z',
    durationMinutes: 120,
    examDurationMinutes: 20,
    questionCount: 1,
    hasFollowUp: false,
    maxFollowUpQuestions: 0,
    isAutoPublishGrades: false,
    questionPoolMode: 'ALL_COURSE_BANK',
    selectedDifficulties: ['medium'],
    selectedCloIds: [],
    passwordRotationSeconds: 300,
    gracePeriodSeconds: 60,
    joinedCount: 1,
    submittedCount: 0,
    createdAt: '2026-12-28T06:50:00Z',
  }
}

function mountExamSession() {
  const router = createMemoryRouter(
    [
      { path: '/in-class-exam/session', element: <InClassExamSessionPage /> },
      { path: '/in-class-exam', element: <div>Trang danh sách ca</div> },
    ],
    { initialEntries: [`/in-class-exam/session?shiftId=${SHIFT_ID}`] },
  )
  return render(<RouterProvider router={router} />)
}

describe('InClassExamSessionPage CT-7 focus-loss F5 persistence', () => {
  beforeEach(() => {
    sessionStorage.clear()
    localStorage.clear()

    const shift = buildShift()
    const nowMs = Date.now()
    const endsAtMs = nowMs + 15 * 60_000
    saveInClassExamSession({
      shift,
      questions: QUESTIONS,
      startedAt: nowMs,
      examEndsAt: endsAtMs,
      joinedAt: new Date(nowMs).toISOString(),
    })

    vi.mocked(inClassShiftService.getStudentShift).mockResolvedValue(shift)
    vi.mocked(inClassShiftService.resumeStudentShift).mockResolvedValue({
      questions: QUESTIONS,
      joinedAt: new Date(nowMs).toISOString(),
      examEndsAt: new Date(endsAtMs).toISOString(),
      remainingSeconds: 900,
      timedOut: false,
      status: 'IN_PROGRESS',
    })
    vi.mocked(inClassShiftService.listStudentResults).mockResolvedValue([])
    vi.mocked(inClassShiftService.reportSecurityEvent).mockResolvedValue(undefined)
  })

  afterEach(() => {
    cleanup()
    clearInClassExamSession()
    clearInClassExamDrafts(SHIFT_ID)
    vi.restoreAllMocks()
  })

  it('persists and shows focus-loss warning after remount/F5 when focusLossCount >= 3 happens on blur prior to refocusing', async () => {
    const view = mountExamSession()
    expect(
      await screen.findByText(/Phân biệt kiểm soát rời màn hình và tạm khóa bài thi trong lớp/i),
    ).toBeInTheDocument()

    // 2 lần rời màn hình rồi quay lại (< 3 lần -> chưa hiện cảnh báo)
    act(() => {
      window.dispatchEvent(new Event('blur'))
      window.dispatchEvent(new Event('focus'))
      window.dispatchEvent(new Event('blur'))
      window.dispatchEvent(new Event('focus'))
    })
    expect(screen.queryByText(/Hệ thống ghi nhận bạn vừa rời màn hình làm bài/i)).toBeNull()

    // Lần thứ 3 rời màn hình qua blur nhưng F5 reload NGAY TRƯỚC KHI refocus
    act(() => {
      window.dispatchEvent(new Event('blur'))
    })
    view.unmount()

    mountExamSession()
    expect(
      await screen.findByText(/Phân biệt kiểm soát rời màn hình và tạm khóa bài thi trong lớp/i),
    ).toBeInTheDocument()
    expect(
      await screen.findByText(/Hệ thống ghi nhận bạn vừa rời màn hình làm bài \(3 lần\)/i),
    ).toBeInTheDocument()
  })

  it('persists and shows focus-loss warning after remount/F5 when focusLossCount >= 3 happens on visibilitychange hidden prior to refocusing', async () => {
    let visibilityState: DocumentVisibilityState = 'visible'
    vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibilityState)

    const view = mountExamSession()
    expect(
      await screen.findByText(/Phân biệt kiểm soát rời màn hình và tạm khóa bài thi trong lớp/i),
    ).toBeInTheDocument()

    // 2 lần chuyển tab và quay lại
    for (let i = 0; i < 2; i += 1) {
      act(() => {
        visibilityState = 'hidden'
        document.dispatchEvent(new Event('visibilitychange'))
      })
      act(() => {
        visibilityState = 'visible'
        document.dispatchEvent(new Event('visibilitychange'))
      })
    }
    expect(screen.queryByText(/Hệ thống ghi nhận bạn vừa rời màn hình làm bài/i)).toBeNull()

    // Lần thứ 3 chuyển sang hidden rồi reload/remount trước khi visible lại
    act(() => {
      visibilityState = 'hidden'
      document.dispatchEvent(new Event('visibilitychange'))
    })
    view.unmount()

    visibilityState = 'visible'
    mountExamSession()
    expect(
      await screen.findByText(/Hệ thống ghi nhận bạn vừa rời màn hình làm bài \(3 lần\)/i),
    ).toBeInTheDocument()
  })
})
