import React from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, RouterProvider, Routes, createMemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { apiClient } from '@/services/api.client'
import {
  getOrCreateInClassDeviceId,
  inClassShiftService,
} from '@/services/inClassShift.service'
import { InClassExamSessionPage } from '@/pages/student/InClassExamSessionPage'
import { InClassShiftResultsPage } from '@/pages/lecturer/InClassShiftResultsPage'
import {
  clearInClassExamDrafts,
  clearInClassExamSession,
  loadInClassExamDrafts,
  saveInClassExamDrafts,
  saveInClassExamSession,
} from '@/utils/inClassExamSessionStorage'
import type { InClassShift, StudentExamQuestion } from '@/types/inClassShift.types'

type HubHandler = (...args: unknown[]) => void

const hubState = vi.hoisted(() => {
  const listeners = new Map<string, Set<HubHandler>>()
  return {
    listeners,
    emit(eventName: string, payload: unknown) {
      const handlers = listeners.get(eventName)
      if (!handlers) return
      for (const handler of handlers) {
        handler(payload)
      }
    },
    reset() {
      listeners.clear()
    },
  }
})

vi.mock('@/services/signalr.service', () => ({
  createInClassShiftHubConnection: () => ({
    state: 'Connected',
    on: vi.fn((eventName: string, handler: HubHandler) => {
      const existing = hubState.listeners.get(eventName) ?? new Set<HubHandler>()
      existing.add(handler)
      hubState.listeners.set(eventName, existing)
    }),
    off: vi.fn((eventName: string, handler: HubHandler) => {
      hubState.listeners.get(eventName)?.delete(handler)
    }),
    onreconnected: vi.fn(),
    onclose: vi.fn(),
    start: vi.fn().mockResolvedValue(undefined),
    stop: vi.fn().mockResolvedValue(undefined),
    invoke: vi.fn().mockResolvedValue(undefined),
  }),
}))

vi.mock('@/hooks/useAudioRecorder', () => ({
  useAudioRecorder: () => ({
    isRecording: false,
    error: null,
    micIssue: null,
    connectionState: 'ready',
    activeDeviceLabel: 'Default Mic',
    inputLevel: 0,
    inputSpectrum: [],
    startRecording: vi.fn().mockResolvedValue(undefined),
    stopRecording: vi.fn().mockResolvedValue(new Blob(['audio'], { type: 'audio/webm' })),
    cancelRecording: vi.fn(),
    clearError: vi.fn(),
    reconnectMicrophone: vi.fn(),
  }),
}))

vi.mock('@/services/speech.service', () => ({
  getSpeechRecognitionLangForCourse: () => 'vi-VN',
  getTtsVoiceForCourse: () => 'vi-VN-HoaiMyNeural',
  isSpeechPlaybackCancellation: () => false,
  playNaturalSpeech: vi.fn().mockResolvedValue(undefined),
  stopSpeechPlayback: vi.fn(),
  transcribeSpeech: vi.fn(),
}))

function buildTestShift(overrides: Partial<InClassShift> = {}): InClassShift {
  return {
    id: 'shift-sec-1',
    classId: 'cls-sec-1',
    className: 'PRN231 - SE1801',
    courseCode: 'PRN231',
    courseName: 'Building Cross-Platform Back-End Application With .NET',
    title: 'Ca kiểm tra an ninh MF-05',
    description: '',
    status: 'ACTIVE',
    isLocked: false,
    startTime: '2026-12-28T07:00:00Z',
    endTime: '2026-12-28T09:00:00Z',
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
    joinedCount: 2,
    submittedCount: 0,
    createdAt: '2026-12-28T06:45:00Z',
    ...overrides,
  }
}

const SAMPLE_QUESTIONS: StudentExamQuestion[] = [
  {
    questionId: 'q-sec-1',
    title: 'CLO1 · Clean Architecture',
    content: 'Trình bày chiều phụ thuộc trong Clean Architecture?',
  },
  {
    questionId: 'q-sec-2',
    title: 'CLO2 · CQRS',
    content: 'Khi nào nên tách Command và Query?',
  },
]

function setDocumentVisibility(state: DocumentVisibilityState) {
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    value: state,
  })
}

describe('MF-05 CT-7 security service contract & UI integration', () => {
  beforeEach(() => {
    sessionStorage.clear()
    localStorage.clear()
    hubState.reset()
    setDocumentVisibility('visible')
  })

  afterEach(() => {
    vi.useRealTimers()
    cleanup()
    clearInClassExamSession()
    clearInClassExamDrafts('shift-sec-1')
    setDocumentVisibility('visible')
    vi.restoreAllMocks()
  })

  it('creates and reuses stable X-Device-Id, falls back safely without randomUUID or localStorage, and sends header on enter/resume', async () => {
    const firstDeviceId = getOrCreateInClassDeviceId()
    const secondDeviceId = getOrCreateInClassDeviceId()

    expect(firstDeviceId.length).toBeGreaterThanOrEqual(16)
    expect(secondDeviceId).toBe(firstDeviceId)
    expect(localStorage.getItem('oes_in_class_device_id')).toBe(firstDeviceId)

    const postSpy = vi.spyOn(apiClient, 'post').mockResolvedValue({
      data: {
        joinedAt: '2026-12-28T07:05:00Z',
        examEndsAt: '2026-12-28T07:25:00Z',
        remainingSeconds: 1200,
        timedOut: false,
        status: 'IN_PROGRESS',
        assignedQuestions: SAMPLE_QUESTIONS,
      },
    } as never)

    await inClassShiftService.enterStudentShift('shift-sec-1', ' 654321 ')
    expect(postSpy).toHaveBeenNthCalledWith(
      1,
      '/student/in-class-shifts/shift-sec-1/enter',
      { otpCode: '654321' },
      { headers: { 'X-Device-Id': firstDeviceId } },
    )

    await inClassShiftService.resumeStudentShift('shift-sec-1')
    expect(postSpy).toHaveBeenNthCalledWith(
      2,
      '/student/in-class-shifts/shift-sec-1/resume',
      undefined,
      { headers: { 'X-Device-Id': firstDeviceId } },
    )

    // Fallback khi thiếu crypto.randomUUID và localStorage ném lỗi (Safari Private mode)
    localStorage.clear()
    const originalRandomUuid = globalThis.crypto?.randomUUID
    if (globalThis.crypto) {
      Object.defineProperty(globalThis.crypto, 'randomUUID', {
        configurable: true,
        value: undefined,
      })
    }
    const getItemSpy = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('QuotaExceededError')
    })
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('QuotaExceededError')
    })

    const fallbackIdA = getOrCreateInClassDeviceId()
    const fallbackIdB = getOrCreateInClassDeviceId()
    expect(fallbackIdA).toMatch(/^[0-9a-f-]{36}$/i)
    expect(fallbackIdB).toBe(fallbackIdA)

    getItemSpy.mockRestore()
    setItemSpy.mockRestore()
    if (globalThis.crypto && originalRandomUuid) {
      Object.defineProperty(globalThis.crypto, 'randomUUID', {
        configurable: true,
        value: originalRandomUuid,
      })
    }
  })

  it('parses isOnHold and holdReason in enterStudentShift, resumeStudentShift, and listSubmissions (camelCase & PascalCase)', async () => {
    const postSpy = vi.spyOn(apiClient, 'post')
    postSpy.mockResolvedValueOnce({
      data: {
        joinedAt: '2026-12-28T07:05:00Z',
        examEndsAt: '2026-12-28T07:25:00Z',
        remainingSeconds: 950,
        timedOut: false,
        status: 'IN_PROGRESS',
        isOnHold: true,
        holdReason: 'Kiểm tra trao đổi tại lớp',
        assignedQuestions: SAMPLE_QUESTIONS,
      },
    } as never)

    const entered = await inClassShiftService.enterStudentShift('shift-sec-1', '123456')
    expect(entered.isOnHold).toBe(true)
    expect(entered.holdReason).toBe('Kiểm tra trao đổi tại lớp')

    postSpy.mockResolvedValueOnce({
      data: {
        JoinedAt: '2026-12-28T07:05:00Z',
        ExamEndsAt: '2026-12-28T07:25:00Z',
        RemainingSeconds: 880,
        TimedOut: false,
        Status: 'IN_PROGRESS',
        IsOnHold: true,
        HoldReason: 'Đổi thiết bị khác giữa giờ',
        assignedQuestions: SAMPLE_QUESTIONS,
      },
    } as never)

    const resumed = await inClassShiftService.resumeStudentShift('shift-sec-1')
    expect(resumed.isOnHold).toBe(true)
    expect(resumed.holdReason).toBe('Đổi thiết bị khác giữa giờ')

    vi.spyOn(apiClient, 'get').mockImplementation(async (url: string) => {
      if (url.endsWith('/submissions')) {
        return { data: [] } as never
      }
      return {
        data: {
          id: 'shift-sec-1',
          status: 'ACTIVE',
          isLocked: false,
          participants: [
            {
              studentId: 'stu-hold-camel',
              studentCode: 'SE180101',
              studentName: 'Nguyễn Tạm Khóa',
              status: 'IN_PROGRESS',
              isOnHold: true,
              holdReason: 'Kiểm tra màn hình',
              joinedAt: '2026-12-28T07:05:00Z',
            },
            {
              StudentId: 'stu-hold-pascal',
              StudentCode: 'SE180102',
              StudentName: 'Trần Đổi Máy',
              Status: 'IN_PROGRESS',
              IsOnHold: true,
              HoldReason: 'Đăng nhập từ máy thứ 2',
              JoinedAt: '2026-12-28T07:06:00Z',
            },
            {
              studentId: 'stu-normal',
              studentCode: 'SE180103',
              studentName: 'Lê Bình Thường',
              status: 'IN_PROGRESS',
              isOnHold: false,
              holdReason: null,
              joinedAt: '2026-12-28T07:07:00Z',
            },
          ],
        },
      } as never
    })

    const rows = await inClassShiftService.listSubmissions('shift-sec-1')
    expect(rows).toHaveLength(3)
    expect(rows.find((item) => item.studentId === 'stu-hold-camel')).toMatchObject({
      isOnHold: true,
      holdReason: 'Kiểm tra màn hình',
    })
    expect(rows.find((item) => item.studentId === 'stu-hold-pascal')).toMatchObject({
      isOnHold: true,
      holdReason: 'Đăng nhập từ máy thứ 2',
    })
    expect(rows.find((item) => item.studentId === 'stu-normal')).toMatchObject({
      isOnHold: false,
      holdReason: null,
    })
  })

  it('calls reportSecurityEvent, listSecurityAlerts (with camelCase/PascalCase & 404 fallback), and setParticipantHold accurately', async () => {
    const deviceId = getOrCreateInClassDeviceId()
    const postSpy = vi.spyOn(apiClient, 'post').mockResolvedValue({ data: {} } as never)

    await inClassShiftService.reportSecurityEvent('shift-sec-1', {
      eventType: 'FOCUS_LOSS',
      focusLossCount: 3,
      awayDurationSeconds: 12,
    })

    expect(postSpy).toHaveBeenCalledWith(
      '/student/in-class-shifts/shift-sec-1/security-events',
      {
        eventType: 'FOCUS_LOSS',
        focusLossCount: 3,
        awayDurationSeconds: 12,
      },
      expect.objectContaining({
        headers: { 'X-Device-Id': deviceId },
        suppressNetworkToast: true,
      }),
    )

    const getSpy = vi.spyOn(apiClient, 'get')
    getSpy.mockResolvedValueOnce({
      data: {
        items: [
          {
            alertId: 'al-1',
            shiftId: 'shift-sec-1',
            studentId: 'stu-1',
            studentCode: 'SE180001',
            studentName: 'Nguyễn Văn A',
            alertType: 'FOCUS_LOSS',
            severity: 'warning',
            message: 'Rời màn hình 3 lần.',
            occurrenceCount: 3,
            awayDurationSeconds: 5,
            occurredAtUtc: '2026-12-28T07:10:00Z',
          },
          {
            AlertId: 'al-2',
            ShiftId: 'shift-sec-1',
            StudentId: 'stu-2',
            StudentCode: 'SE180002',
            StudentName: 'Trần Thị B',
            AlertType: 'RESUME_DEVICE_MISMATCH',
            Severity: 'high',
            Message: 'Vào lại ca thi từ trình duyệt khác.',
            OccurrenceCount: 1,
            DeviceId: 'dev-other',
            IpAddress: '10.0.0.25',
            OccurredAtUtc: '2026-12-28T07:12:00Z',
          },
        ],
      },
    } as never)

    const alerts = await inClassShiftService.listSecurityAlerts('shift-sec-1')
    expect(getSpy).toHaveBeenCalledWith('/lecturer/in-class-shifts/shift-sec-1/security-alerts')
    expect(alerts).toHaveLength(2)
    // Sắp xếp mới nhất lên đầu
    expect(alerts[0]).toMatchObject({
      alertId: 'al-2',
      alertType: 'RESUME_DEVICE_MISMATCH',
      severity: 'high',
      studentCode: 'SE180002',
      deviceId: 'dev-other',
      ipAddress: '10.0.0.25',
    })
    expect(alerts[1]).toMatchObject({
      alertId: 'al-1',
      alertType: 'FOCUS_LOSS',
      severity: 'warning',
      occurrenceCount: 3,
      awayDurationSeconds: 5,
    })

    // Fallback sang GET /lecturer/in-class-shifts/{shiftId} khi /security-alerts trả 404
    getSpy
      .mockRejectedValueOnce({ status: 404 })
      .mockResolvedValueOnce({
        data: {
          id: 'shift-sec-1',
          SecurityAlerts: [
            {
              AlertId: 'al-otp-1',
              ShiftId: 'shift-sec-1',
              StudentId: 'stu-3',
              StudentCode: 'SE180003',
              StudentName: 'Lê Văn C',
              AlertType: 'OTP_BRUTE_FORCE',
              OccurrenceCount: 5,
              OccurredAtUtc: '2026-12-28T07:14:00Z',
            },
          ],
        },
      } as never)

    const fallbackAlerts = await inClassShiftService.listSecurityAlerts('shift-sec-1')
    expect(fallbackAlerts).toHaveLength(1)
    expect(fallbackAlerts[0]).toMatchObject({
      alertId: 'al-otp-1',
      alertType: 'OTP_BRUTE_FORCE',
      severity: 'high',
      occurrenceCount: 5,
    })

    // setParticipantHold chuẩn hóa reason & phản hồi PascalCase
    postSpy.mockClear()
    postSpy.mockResolvedValueOnce({
      data: {
        ShiftId: 'shift-sec-1',
        StudentId: 'stu-1',
        IsOnHold: true,
        Reason: 'Kiểm tra trao đổi tại lớp',
        UpdatedByUserId: 'lec-1',
        UpdatedAtUtc: '2026-12-28T07:15:00Z',
      },
    } as never)

    const heldState = await inClassShiftService.setParticipantHold('shift-sec-1', 'stu-1', {
      isOnHold: true,
      reason: '  Kiểm tra trao đổi tại lớp  ',
    })
    expect(postSpy).toHaveBeenCalledWith(
      '/lecturer/in-class-shifts/shift-sec-1/participants/stu-1/hold',
      {
        isOnHold: true,
        reason: 'Kiểm tra trao đổi tại lớp',
      },
    )
    expect(heldState).toEqual({
      shiftId: 'shift-sec-1',
      studentId: 'stu-1',
      isOnHold: true,
      reason: 'Kiểm tra trao đổi tại lớp',
      updatedByUserId: 'lec-1',
      updatedAtUtc: '2026-12-28T07:15:00Z',
    })
  })

  it('deduplicates blur+visibilitychange on InClassExamSessionPage, warns at >=3 switches or >10s away without auto-locking, and handles SignalR / 403 hold', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const shift = buildTestShift()
    const nowMs = Date.now()
    const endsAtMs = nowMs + 15 * 60_000

    saveInClassExamSession({
      shift,
      questions: SAMPLE_QUESTIONS,
      startedAt: nowMs,
      examEndsAt: endsAtMs,
      joinedAt: new Date(nowMs).toISOString(),
    })
    saveInClassExamDrafts(shift.id, {
      drafts: { 'q-sec-1': 'Bản nháp quan trọng của sinh viên cần giữ nguyên' },
      questionIndex: 0,
    })

    vi.spyOn(inClassShiftService, 'getStudentShift').mockResolvedValue(shift)
    const resumeSpy = vi.spyOn(inClassShiftService, 'resumeStudentShift').mockResolvedValue({
      questions: SAMPLE_QUESTIONS,
      joinedAt: new Date(nowMs).toISOString(),
      examEndsAt: new Date(endsAtMs).toISOString(),
      remainingSeconds: 900,
      timedOut: false,
      status: 'IN_PROGRESS',
      isOnHold: false,
      holdReason: null,
    })
    vi.spyOn(inClassShiftService, 'listStudentResults').mockResolvedValue([])
    const reportSpy = vi
      .spyOn(inClassShiftService, 'reportSecurityEvent')
      .mockResolvedValue(undefined)
    const submitSpy = vi.spyOn(inClassShiftService, 'submitStudentAnswer')

    const router = createMemoryRouter(
      [
        { path: '/in-class-exam/session', element: React.createElement(InClassExamSessionPage) },
        { path: '/in-class-exam', element: React.createElement('div', null, 'Danh sách ca') },
      ],
      { initialEntries: [`/in-class-exam/session?shiftId=${shift.id}`] },
    )

    render(React.createElement(RouterProvider, { router }))
    const textarea = (await screen.findByLabelText(
      /Nội dung trả lời để kiểm tra và chỉnh sửa/i,
    )) as HTMLTextAreaElement
    expect(textarea.value).toBe('Bản nháp quan trọng của sinh viên cần giữ nguyên')

    // Lần 1 & Lần 2: bắn đồng thời blur + visibilitychange(hidden) chỉ được tính là 1 lần mỗi lượt;
    // gửi sự kiện tích lũy ngầm về BE (focusLossCount = 1, 2) nhưng chưa bật banner cảnh báo trên UI khi < 10s
    for (let turn = 1; turn <= 2; turn += 1) {
      act(() => {
        window.dispatchEvent(new Event('blur'))
        setDocumentVisibility('hidden')
        document.dispatchEvent(new Event('visibilitychange'))
      })
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2_000)
      })
      act(() => {
        setDocumentVisibility('visible')
        document.dispatchEvent(new Event('visibilitychange'))
        window.dispatchEvent(new Event('focus'))
      })
    }
    expect(reportSpy).toHaveBeenCalledTimes(2)
    expect(reportSpy).toHaveBeenNthCalledWith(
      1,
      shift.id,
      expect.objectContaining({ eventType: 'FOCUS_LOSS', focusLossCount: 1 }),
    )
    expect(reportSpy).toHaveBeenNthCalledWith(
      2,
      shift.id,
      expect.objectContaining({ eventType: 'FOCUS_LOSS', focusLossCount: 2 }),
    )
    expect(
      screen.queryByText(/Hệ thống ghi nhận bạn vừa rời màn hình làm bài/i),
    ).toBeNull()

    // Giả lập sinh viên bấm F5 tải lại trang (unmount + remount InClassExamSessionPage) sau 2 lần chuyển tab ngắn:
    // bộ đếm focusLossCount được giữ trong sessionStorage nên lần chuyển tab ngắn tiếp theo đạt ngay mốc 3!
    cleanup()
    const reloadedRouter = createMemoryRouter(
      [
        { path: '/in-class-exam/session', element: React.createElement(InClassExamSessionPage) },
        { path: '/in-class-exam', element: React.createElement('div', null, 'Danh sách ca') },
      ],
      { initialEntries: [`/in-class-exam/session?shiftId=${shift.id}`] },
    )
    render(React.createElement(RouterProvider, { router: reloadedRouter }))
    const reloadedTextarea = (await screen.findByLabelText(
      /Nội dung trả lời để kiểm tra và chỉnh sửa/i,
    )) as HTMLTextAreaElement

    // Lần 3 rời màn hình ngắn (ngay sau F5) -> gửi cảnh báo FOCUS_LOSS (focusLossCount = 3), bật banner nhưng KHÔNG tự khóa textarea
    act(() => {
      window.dispatchEvent(new Event('blur'))
      setDocumentVisibility('hidden')
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2_000)
    })
    act(() => {
      setDocumentVisibility('visible')
      document.dispatchEvent(new Event('visibilitychange'))
      window.dispatchEvent(new Event('focus'))
    })

    expect(reportSpy).toHaveBeenCalledTimes(3)
    expect(reportSpy).toHaveBeenLastCalledWith(
      shift.id,
      expect.objectContaining({
        eventType: 'FOCUS_LOSS',
        focusLossCount: 3,
      }),
    )
    expect(
      await screen.findByText(/Hệ thống ghi nhận bạn vừa rời màn hình làm bài \(3 lần\)/i),
    ).toBeInTheDocument()
    expect(reloadedTextarea.disabled).toBe(false)

    // Lần 4 rời màn hình quá 10.5 giây -> gửi cảnh báo ngay khi đang ở ngoài màn hình mà không đợi quay lại
    act(() => {
      setDocumentVisibility('hidden')
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(11_000)
    })
    expect(reportSpy).toHaveBeenCalledTimes(4)
    expect(reportSpy).toHaveBeenLastCalledWith(
      shift.id,
      expect.objectContaining({
        eventType: 'FOCUS_LOSS',
        focusLossCount: 4,
        awayDurationSeconds: expect.any(Number),
      }),
    )
    const longCallPayload = reportSpy.mock.calls[3][1]
    expect(longCallPayload.awayDurationSeconds).toBeGreaterThanOrEqual(11)

    // Quay lại tab sau khi đã bắn ở mốc 10.5s -> không bắn trùng lần 2 cho cùng lượt rời
    act(() => {
      setDocumentVisibility('visible')
      document.dispatchEvent(new Event('visibilitychange'))
    })
    expect(reportSpy).toHaveBeenCalledTimes(4)

    // Giảng viên bấm Tạm khóa qua SignalR -> khóa thao tác ngay nhưng giữ 100% nháp
    act(() => {
      hubState.emit('InClassParticipantHoldChanged', {
        shiftId: shift.id,
        studentId: 'stu-1',
        isOnHold: true,
        reason: 'Kiểm tra trao đổi tại bàn 3',
      })
    })

    expect(
      await screen.findByText('Bài làm đang được Giảng viên tạm khóa'),
    ).toBeInTheDocument()
    expect(screen.getByText(/Kiểm tra trao đổi tại bàn 3/)).toBeInTheDocument()
    expect(reloadedTextarea.disabled).toBe(true)
    expect(loadInClassExamDrafts(shift.id)?.drafts['q-sec-1']).toBe(
      'Bản nháp quan trọng của sinh viên cần giữ nguyên',
    )

    // Bấm "Kiểm tra lại trạng thái" khi Giảng viên đã mở khóa trên máy chủ
    resumeSpy.mockResolvedValueOnce({
      questions: SAMPLE_QUESTIONS,
      joinedAt: new Date(nowMs).toISOString(),
      examEndsAt: new Date(endsAtMs).toISOString(),
      remainingSeconds: 860,
      timedOut: false,
      status: 'IN_PROGRESS',
      isOnHold: false,
      holdReason: null,
    })
    fireEvent.click(screen.getByRole('button', { name: /Kiểm tra lại trạng thái/i }))
    await waitFor(() => {
      expect(screen.queryByText('Bài làm đang được Giảng viên tạm khóa')).toBeNull()
    })
    expect(reloadedTextarea.disabled).toBe(false)

    // Nếu SignalR rớt mạng và API submitStudentAnswer trả 403 PARTICIPANT_ON_HOLD -> tự bật chế độ tạm khóa
    submitSpy.mockRejectedValueOnce({
      status: 403,
      errorCode: 'PARTICIPANT_ON_HOLD',
      detail: 'Bài làm đang được Giảng viên tạm khóa để kiểm tra.',
    })
    fireEvent.click(screen.getByRole('button', { name: /^Câu tiếp$/i }))
    expect(
      await screen.findByText('Bài làm đang được Giảng viên tạm khóa'),
    ).toBeInTheDocument()
    expect(reloadedTextarea.disabled).toBe(true)
  })

  it('renders security alerts panel, realtime SignalR alerts, and hold/unhold controls on InClassShiftResultsPage', async () => {
    const activeShift = buildTestShift({ status: 'ACTIVE', joinedCount: 1, submittedCount: 0 })
    vi.spyOn(inClassShiftService, 'getShift').mockResolvedValue(activeShift)
    vi.spyOn(inClassShiftService, 'listSubmissions').mockResolvedValue([
      {
        id: 'stu-live-1',
        shiftId: activeShift.id,
        studentId: 'stu-live-1',
        studentCode: 'SE180999',
        studentEmail: 'anvse180999@fpt.edu.vn',
        studentName: 'Nguyễn Sinh Viên Đang Thi',
        status: 'IN_PROGRESS',
        isOnHold: false,
        holdReason: null,
        aiScore: null,
        finalScore: null,
        overridden: false,
        answers: [],
        joinedAt: '2026-12-28T07:05:00Z',
        submittedAt: null,
      },
    ])
    vi.spyOn(inClassShiftService, 'listSecurityAlerts').mockResolvedValue([
      {
        alertId: 'alert-init-1',
        shiftId: activeShift.id,
        studentId: 'stu-live-1',
        studentCode: 'SE180999',
        studentName: 'Nguyễn Sinh Viên Đang Thi',
        alertType: 'FOCUS_LOSS',
        severity: 'warning',
        message: 'Rời màn hình làm bài 3 lần.',
        occurrenceCount: 3,
        awayDurationSeconds: 6,
        occurredAtUtc: '2026-12-28T07:08:00Z',
      },
    ])
    const setHoldSpy = vi
      .spyOn(inClassShiftService, 'setParticipantHold')
      .mockImplementation(async (shiftId, studentId, payload) => ({
        shiftId,
        studentId,
        isOnHold: payload.isOnHold,
        reason: payload.reason?.trim() || null,
        updatedAtUtc: '2026-12-28T07:10:00Z',
      }))

    render(
      React.createElement(
        MemoryRouter,
        {
          initialEntries: [
            `/lecturer/classes/${activeShift.classId}/shifts/${activeShift.id}/results`,
          ],
        },
        React.createElement(
          Routes,
          null,
          React.createElement(Route, {
            path: '/lecturer/classes/:classId/shifts/:shiftId/results',
            element: React.createElement(InClassShiftResultsPage),
          }),
        ),
      ),
    )

    expect(await screen.findByText('Giám sát an ninh ca kiểm tra')).toBeInTheDocument()
    expect(screen.getByText('Rời màn hình: 1')).toBeInTheDocument()
    expect(screen.getByText('1 cảnh báo an ninh')).toBeInTheDocument()

    // Bắn thêm cảnh báo realtime qua SignalR -> tự động cập nhật lên đầu danh sách & huy hiệu thành 2 cảnh báo
    act(() => {
      hubState.emit('InClassSecurityAlert', {
        alertId: 'alert-rt-2',
        shiftId: activeShift.id,
        studentId: 'stu-live-1',
        studentCode: 'SE180999',
        studentName: 'Nguyễn Sinh Viên Đang Thi',
        alertType: 'RESUME_DEVICE_MISMATCH',
        severity: 'high',
        message: 'Đăng nhập tiếp tục ca thi từ thiết bị khác.',
        occurrenceCount: 1,
        occurredAtUtc: '2026-12-28T07:09:30Z',
      })
    })

    expect(await screen.findByText('Vào lại từ thiết bị khác: 1')).toBeInTheDocument()
    expect(screen.getByText('2 cảnh báo an ninh')).toBeInTheDocument()

    // Giảng viên bấm "Tạm khóa bài" -> nhập lý do -> gọi setParticipantHold và đổi sang "Đang tạm khóa" + "Mở khóa bài"
    const holdButtons = screen.getAllByRole('button', { name: /^Tạm khóa bài$/i })
    fireEvent.click(holdButtons[0])

    expect(await screen.findByText('Tạm khóa bài làm sinh viên')).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText(/Lý do tạm khóa/i), {
      target: { value: 'Kiểm tra đổi thiết bị tại lớp' },
    })
    const dialogSubmitBtn = screen
      .getAllByRole('button', { name: /^Tạm khóa bài$/i })
      .find((btn) => btn.closest('[role="dialog"]'))
    expect(dialogSubmitBtn).toBeDefined()
    fireEvent.click(dialogSubmitBtn!)

    await waitFor(() => {
      expect(setHoldSpy).toHaveBeenCalledWith(activeShift.id, 'stu-live-1', {
        isOnHold: true,
        reason: 'Kiểm tra đổi thiết bị tại lớp',
      })
    })
    expect(await screen.findByText('Đang tạm khóa')).toBeInTheDocument()

    // Bấm "Mở khóa bài" trên dòng sinh viên -> gọi setParticipantHold với isOnHold: false
    fireEvent.click(screen.getByRole('button', { name: /^Mở khóa bài$/i }))
    await waitFor(() => {
      expect(setHoldSpy).toHaveBeenCalledWith(activeShift.id, 'stu-live-1', {
        isOnHold: false,
        reason: undefined,
      })
    })
    await waitFor(() => {
      expect(screen.queryByText('Đang tạm khóa')).toBeNull()
    })
  })
})
