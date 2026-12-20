import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import apiClient from '@/services/api.client'
import { kioskExamService } from '@/services/kioskExam.service'
import { officialExamService } from '@/services/officialExam.service'
import { proctorService } from '@/services/proctor.service'
import { OfficialExamPage } from '@/pages/student/OfficialExamPage'
import { ProctorAttendancePage } from '@/pages/proctor/ProctorAttendancePage'
import { ExaminationOfficerShiftMonitorPage } from '@/pages/examination-officer/ExaminationOfficerShiftMonitorPage'
import { AuditEvidencePage } from '@/pages/lecturer/AuditEvidencePage'
import { TicketCheckInPhotoDialog } from '@/components/official-exams/TicketCheckInPhotoDialog'
import {
  CHECK_IN_PHOTO_DEFAULT_QUALITY,
  CHECK_IN_PHOTO_FALLBACK_QUALITY,
  CHECK_IN_PHOTO_MAX_BYTES,
  captureVideoFrameAsJpeg,
  mapCameraErrorMessage,
} from '@/lib/checkInPhotoCapture'
import { webKioskBridge } from '@/lib/kioskNativeBridge'
import { useAuth } from '@/hooks/useAuth'
import { useAudioRecorder } from '@/hooks/useAudioRecorder'
import { useAntiCheatHub } from '@/hooks/useAntiCheatHub'
import type { KioskTicketState, KioskWorkstationTicket } from '@/types/kiosk.types'
import type { AuditEvidenceItem } from '@/types/officialExam.types'
import type { ShiftAttendanceMonitor } from '@/types/proctor.types'

vi.mock('@/hooks/useAuth', () => ({
  useAuth: vi.fn(),
}))

vi.mock('@/hooks/useAudioRecorder', () => ({
  useAudioRecorder: vi.fn(),
}))

vi.mock('@/hooks/useAntiCheatHub', () => ({
  useAntiCheatHub: vi.fn(),
}))

function createWritingOnlyTicket(
  overrides: Partial<KioskWorkstationTicket> = {},
): KioskWorkstationTicket {
  return {
    id: 'ticket-photo-1',
    shiftId: 'shift-photo-1',
    sessionTitle: 'SWR302 Official Writing Exam',
    shiftName: 'Ca 1',
    roomLab: 'Lab 204',
    startTime: '2026-12-07T08:00:00.000Z',
    endTime: '2026-12-07T09:30:00.000Z',
    shiftStatus: 'in_progress',
    studentId: 'student-photo-1',
    seatNumber: 8,
    status: 'IN_PROGRESS',
    examSetId: 'set-photo-1',
    examSetCode: 'SET-PHOTO-01',
    examCode: 'SWR302-FA26-08',
    examInputMode: 'VoiceWithTranscriptEdit',
    transcriptBufferSeconds: 60,
    hasFollowUp: false,
    maxFollowUpQuestions: 0,
    examAttemptType: 'FE',
    isExamPublished: true,
    isKioskLocked: false,
    deviceId: webKioskBridge.getDeviceId(),
    deviceLockedAt: '2026-12-07T08:00:00.000Z',
    deviceUnlockCount: 0,
    violationCount: 0,
    maxViolations: 3,
    lockThreshold: 4,
    remainingStrikes: 4,
    serverNowUtc: '2026-12-07T08:05:00.000Z',
    followUps: [],
    hasCheckInPhoto: false,
    checkInPhotoCapturedAtUtc: null,
    requireCheckInPhoto: false,
    questions: [
      {
        questionId: 'q-write-photo-1',
        orderIndex: 1,
        title: 'Requirement Specification',
        content: 'Viết đặc tả yêu cầu chức năng cho mô-đun xác thực.',
        bloomLevel: 'Apply',
        difficulty: 'medium',
        imageUrl: null,
        imageDescription: null,
        archetypeCode: 'TEXT_WRITING',
        gradingMode: 'TEXT_RUBRIC',
      },
    ],
    ...overrides,
  }
}

function createTicketState(ticket: KioskWorkstationTicket): KioskTicketState {
  return {
    ticketId: ticket.id,
    shiftId: ticket.shiftId,
    status: ticket.status,
    isExamPublished: ticket.isExamPublished,
    isKioskLocked: ticket.isKioskLocked,
    violationCount: ticket.violationCount,
    maxViolations: ticket.maxViolations,
    lockThreshold: ticket.lockThreshold,
    remainingStrikes: ticket.remainingStrikes,
    serverNowUtc: ticket.serverNowUtc,
    deviceId: ticket.deviceId,
    deviceLockedAt: ticket.deviceLockedAt,
    deviceUnlockCount: ticket.deviceUnlockCount,
    followUps: [],
    hasCheckInPhoto: ticket.hasCheckInPhoto,
    checkInPhotoCapturedAtUtc: ticket.checkInPhotoCapturedAtUtc,
    requireCheckInPhoto: ticket.requireCheckInPhoto,
  }
}

describe('Package 2 — Student Check-in Photo Capture, Contract v2.2 & RBAC Viewers', () => {
  const originalMediaDevices = navigator.mediaDevices
  const originalGetContext = HTMLCanvasElement.prototype.getContext
  const originalToBlob = HTMLCanvasElement.prototype.toBlob

  beforeEach(() => {
    vi.clearAllMocks()
    sessionStorage.clear()
    localStorage.clear()
    webKioskBridge.clearSessionToken('ticket-photo-1')

    vi.mocked(useAuth).mockReturnValue({
      user: {
        id: 'student-photo-1',
        email: 'sv.photo@fpt.edu.vn',
        fullName: 'Nguyễn Minh Quân',
        studentCode: 'SE180123',
        role: 'Student',
      },
      isAuthenticated: true,
    } as never)

    vi.mocked(useAudioRecorder).mockReturnValue({
      isRecording: false,
      error: null,
      micIssue: null,
      connectionState: 'idle',
      activeDeviceLabel: '',
      startRecording: vi.fn(async () => undefined),
      stopRecording: vi.fn(async () => new Blob(['audio'], { type: 'audio/webm' })),
      cancelRecording: vi.fn(),
      reconnectMicrophone: vi.fn(async () => true),
    } as never)

    vi.mocked(useAntiCheatHub).mockReturnValue({
      status: 'connected',
      isConnected: true,
      alerts: [],
      latestAlert: null,
      reconnectVersion: 0,
      lastError: null,
      clearAlerts: vi.fn(),
    } as never)
  })

  afterEach(() => {
    vi.restoreAllMocks()
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      writable: true,
      value: originalMediaDevices,
    })
    HTMLCanvasElement.prototype.getContext = originalGetContext
    HTMLCanvasElement.prototype.toBlob = originalToBlob
  })

  describe('1. checkInPhotoCapture helper & API contract', () => {
    it('scales video frame within 640x480 and re-compresses at 0.65 when 0.82 blob exceeds 1 MB', async () => {
      const drawImage = vi.fn()
      HTMLCanvasElement.prototype.getContext = vi.fn(() => ({ drawImage }) as never)
      const qualities: number[] = []
      HTMLCanvasElement.prototype.toBlob = vi.fn((callback, _type, quality) => {
        const q = typeof quality === 'number' ? quality : 0
        qualities.push(q)
        if (q === CHECK_IN_PHOTO_DEFAULT_QUALITY) {
          callback(new Blob([new Uint8Array(CHECK_IN_PHOTO_MAX_BYTES + 1024)], { type: 'image/jpeg' }))
        } else {
          callback(new Blob([new Uint8Array(128 * 1024)], { type: 'image/jpeg' }))
        }
      })

      const fakeVideo = { readyState: 2, videoWidth: 1280, videoHeight: 960 } as HTMLVideoElement
      const result = await captureVideoFrameAsJpeg(fakeVideo)

      expect(result.width).toBe(640)
      expect(result.height).toBe(480)
      expect(result.qualityUsed).toBe(CHECK_IN_PHOTO_FALLBACK_QUALITY)
      expect(qualities).toEqual([CHECK_IN_PHOTO_DEFAULT_QUALITY, CHECK_IN_PHOTO_FALLBACK_QUALITY])
      expect(drawImage).toHaveBeenCalledWith(fakeVideo, 0, 0, 640, 480)
    })

    it('rejects capture before webcam decodes a real frame (prevents uploading black 640x480 JPEG)', async () => {
      const drawImage = vi.fn()
      HTMLCanvasElement.prototype.getContext = vi.fn(() => ({ drawImage }) as never)

      await expect(
        captureVideoFrameAsJpeg({ readyState: 1, videoWidth: 640, videoHeight: 480 } as HTMLVideoElement),
      ).rejects.toThrow(/Camera chưa sẵn sàng khung hình thật/i)

      await expect(
        captureVideoFrameAsJpeg({ readyState: 2, videoWidth: 0, videoHeight: 480 } as HTMLVideoElement),
      ).rejects.toThrow(/Camera chưa sẵn sàng khung hình thật/i)

      await expect(
        captureVideoFrameAsJpeg({ readyState: 2, videoWidth: 640, videoHeight: 0 } as HTMLVideoElement),
      ).rejects.toThrow(/Camera chưa sẵn sàng khung hình thật/i)

      expect(drawImage).not.toHaveBeenCalled()
    })

    it('maps camera errors cleanly into Vietnamese messages', () => {
      expect(mapCameraErrorMessage({ name: 'NotFoundError' }).message).toMatch(/Không tìm thấy camera/i)
      expect(mapCameraErrorMessage({ name: 'NotAllowedError' }).message).toMatch(/từ chối quyền/i)
      expect(mapCameraErrorMessage({ name: 'NotReadableError' }).message).toMatch(/ứng dụng khác/i)
    })

    it('uploads multipart FormData field "photo" without manual Content-Type and forwards Kiosk headers', async () => {
      const postSpy = vi.spyOn(apiClient, 'post').mockResolvedValueOnce({
        data: {
          ticketId: 'ticket-photo-1',
          hasCheckInPhoto: true,
          capturedAtUtc: '2026-12-07T08:05:10Z',
          sha256: 'a'.repeat(64),
          previewUrl: 'https://r2.example.com/check-in-preview.jpg',
          previewExpiresAtUtc: '2026-12-07T08:10:10Z',
          contentType: 'image/jpeg',
          sizeBytes: 184320,
        },
      })

      const photoBlob = new Blob(['jpeg-bytes'], { type: 'image/jpeg' })
      const response = await kioskExamService.uploadCheckInPhoto('ticket-photo-1', photoBlob, {
        deviceId: 'WEB-KIOSK-DEVICE-001',
        kioskSessionToken: 'session-token-123',
        kioskVersion: '2.2.0',
      })

      expect(postSpy).toHaveBeenCalledTimes(1)
      const [url, body, config] = postSpy.mock.calls[0]
      expect(url).toBe('/official-exams/tickets/ticket-photo-1/check-in-photo')
      expect(body).toBeInstanceOf(FormData)
      expect((body as FormData).get('photo')).toBeInstanceOf(File)
      expect(config?.headers).toEqual({
        'X-Device-Id': 'WEB-KIOSK-DEVICE-001',
        'X-Kiosk-Session-Token': 'session-token-123',
        'X-Kiosk-Version': '2.2.0',
      })
      expect((config?.headers as Record<string, string>)['Content-Type']).toBeUndefined()
      expect(response.hasCheckInPhoto).toBe(true)
      expect(response.capturedAtUtc).toBe('2026-12-07T08:05:10Z')
    })

    it('supports both checkInPhotoCapturedAtUtc and legacy checkInPhotoCapturedAt on proctor & audit DTOs', async () => {
      vi.spyOn(apiClient, 'get')
        .mockResolvedValueOnce({
          data: {
            shiftId: 's-1',
            shiftName: 'Ca 1',
            roomLab: 'Lab 101',
            shiftStatus: 'IN_PROGRESS',
            startTime: '2026-12-07T08:00:00Z',
            endTime: '2026-12-07T09:30:00Z',
            totalSeats: 24,
            seats: [
              {
                seatNumber: 1,
                isOccupied: true,
                ticketId: 't-1',
                studentId: 'u-1',
                studentCode: 'SE180001',
                fullName: 'SV Một',
                isCheckedIn: true,
                isSuspended: false,
                hasCheckInPhoto: true,
                checkInPhotoCapturedAt: '2026-12-07T08:01:00Z',
              },
            ],
          },
        })
        .mockResolvedValueOnce({
          data: [
            {
              ticketId: 't-1',
              studentCode: 'SE180001',
              fullName: 'SV Một',
              seatNumber: 1,
              status: 'AI_GRADED',
              aiScore: 8.5,
              confidenceScore: 0.9,
              isSuspicious: false,
              isLocked: false,
              hasCheckInPhoto: true,
              checkInPhotoCapturedAt: '2026-12-07T08:01:00Z',
            },
          ],
        })

      const attendance = await proctorService.getShiftAttendance('s-1')
      expect(attendance.seats[0].hasCheckInPhoto).toBe(true)
      expect(attendance.seats[0].checkInPhotoCapturedAtUtc).toBe('2026-12-07T08:01:00Z')

      const audit = await officialExamService.getAuditEvidence('s-1')
      expect(audit[0].hasCheckInPhoto).toBe(true)
      expect(audit[0].checkInPhotoCapturedAtUtc).toBe('2026-12-07T08:01:00Z')
    })
  })

  describe('2. OfficialExamPage Pre-Check webcam capture, track stop & fallback', () => {
    it('captures webcam JPEG, stops all video tracks immediately after capture & on unmount, and unblocks start button', async () => {
      const stopTrack = vi.fn()
      const fakeStream = {
        getTracks: () => [{ stop: stopTrack }],
      } as unknown as MediaStream
      const getUserMedia = vi.fn(async () => fakeStream)
      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        writable: true,
        value: { getUserMedia },
      })

      HTMLCanvasElement.prototype.getContext = vi.fn(() => ({ drawImage: vi.fn() }) as never)
      HTMLCanvasElement.prototype.toBlob = vi.fn((callback) => {
        callback(new Blob(['captured-jpeg'], { type: 'image/jpeg' }))
      })

      const ticket = createWritingOnlyTicket({ hasCheckInPhoto: false, requireCheckInPhoto: false })
      vi.spyOn(kioskExamService, 'getCurrentTicket').mockResolvedValue(ticket)
      vi.spyOn(kioskExamService, 'getTicketState').mockResolvedValue(createTicketState(ticket))
      const uploadSpy = vi.spyOn(kioskExamService, 'uploadCheckInPhoto').mockResolvedValue({
        ticketId: ticket.id,
        hasCheckInPhoto: true,
        capturedAtUtc: '2026-12-07T08:05:30Z',
        sha256: 'b'.repeat(64),
        previewUrl: 'https://r2.example.com/photo-1.jpg',
        previewExpiresAtUtc: '2026-12-07T08:10:30Z',
        contentType: 'image/jpeg',
        sizeBytes: 150000,
      })

      render(<OfficialExamPage />)

      const captureBtn = await screen.findByRole('button', { name: 'Chụp ảnh' })
      expect(getUserMedia).toHaveBeenCalledWith({
        video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: 'user' },
      })
      expect(captureBtn).toBeDisabled()
      expect(screen.getByText(/Đang chờ camera hiển thị khung hình rõ nét/i)).toBeInTheDocument()

      const startBtn = screen.getByRole('button', {
        name: 'Bắt đầu làm bài & Vào chế độ toàn màn hình',
      })
      expect(startBtn).toBeDisabled()

      const videoEl = screen.getByLabelText('Khung xem trước camera xác thực') as HTMLVideoElement
      Object.defineProperty(videoEl, 'readyState', { configurable: true, value: 2 })
      Object.defineProperty(videoEl, 'videoWidth', { configurable: true, value: 640 })
      Object.defineProperty(videoEl, 'videoHeight', { configurable: true, value: 480 })
      fireEvent.loadedData(videoEl)
      expect(captureBtn).toBeEnabled()

      fireEvent.click(captureBtn)

      await waitFor(() => expect(stopTrack).toHaveBeenCalledTimes(1))
      await waitFor(() =>
        expect(uploadSpy).toHaveBeenCalledWith(
          ticket.id,
          expect.any(Blob),
          expect.objectContaining({ deviceId: expect.stringMatching(/^WEB-KIOSK-/) }),
        ),
      )

      expect(await screen.findByText('Đã chụp ảnh xác thực')).toBeInTheDocument()
      expect(screen.getByAltText('Ảnh xác thực khuôn mặt vừa chụp')).toHaveAttribute(
        'src',
        'https://r2.example.com/photo-1.jpg',
      )
      expect(screen.getByRole('button', { name: 'Chụp lại' })).toBeInTheDocument()
      expect(startBtn).toBeEnabled()
    })

    it('lets student preview captured photo and retake freely before entering the exam', async () => {
      const stopTrack = vi.fn()
      const fakeStream = {
        getTracks: () => [{ stop: stopTrack }],
      } as unknown as MediaStream
      const getUserMedia = vi.fn(async () => fakeStream)
      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        writable: true,
        value: { getUserMedia },
      })

      HTMLCanvasElement.prototype.getContext = vi.fn(() => ({ drawImage: vi.fn() }) as never)
      HTMLCanvasElement.prototype.toBlob = vi.fn((callback) => {
        callback(new Blob(['captured-jpeg'], { type: 'image/jpeg' }))
      })

      const ticket = createWritingOnlyTicket({ hasCheckInPhoto: false, requireCheckInPhoto: false })
      vi.spyOn(kioskExamService, 'getCurrentTicket').mockResolvedValue(ticket)
      vi.spyOn(kioskExamService, 'getTicketState').mockResolvedValue(createTicketState(ticket))
      const uploadSpy = vi
        .spyOn(kioskExamService, 'uploadCheckInPhoto')
        .mockResolvedValueOnce({
          ticketId: ticket.id,
          hasCheckInPhoto: true,
          capturedAtUtc: '2026-12-07T08:05:30Z',
          sha256: '1'.repeat(64),
          previewUrl: 'https://r2.example.com/photo-first.jpg',
          previewExpiresAtUtc: '2026-12-07T08:10:30Z',
          contentType: 'image/jpeg',
          sizeBytes: 150000,
        })
        .mockResolvedValueOnce({
          ticketId: ticket.id,
          hasCheckInPhoto: true,
          capturedAtUtc: '2026-12-07T08:06:00Z',
          sha256: '2'.repeat(64),
          previewUrl: 'https://r2.example.com/photo-retake.jpg',
          previewExpiresAtUtc: '2026-12-07T08:11:00Z',
          contentType: 'image/jpeg',
          sizeBytes: 162000,
        })

      render(<OfficialExamPage />)

      const captureFirstBtn = await screen.findByRole('button', { name: 'Chụp ảnh' }, { timeout: 5000 })
      const firstVideo = screen.getByLabelText('Khung xem trước camera xác thực') as HTMLVideoElement
      Object.defineProperty(firstVideo, 'readyState', { configurable: true, value: 2 })
      Object.defineProperty(firstVideo, 'videoWidth', { configurable: true, value: 640 })
      Object.defineProperty(firstVideo, 'videoHeight', { configurable: true, value: 480 })
      fireEvent.canPlay(firstVideo)
      fireEvent.click(captureFirstBtn)

      expect(
        await screen.findByAltText('Ảnh xác thực khuôn mặt vừa chụp', undefined, { timeout: 5000 }),
      ).toHaveAttribute(
        'src',
        'https://r2.example.com/photo-first.jpg',
      )

      fireEvent.click(screen.getByRole('button', { name: 'Chụp lại' }))

      const captureSecondBtn = await screen.findByRole('button', { name: 'Chụp ảnh' }, { timeout: 5000 })
      expect(captureSecondBtn).toBeDisabled()
      const secondVideo = screen.getByLabelText('Khung xem trước camera xác thực') as HTMLVideoElement
      Object.defineProperty(secondVideo, 'readyState', { configurable: true, value: 2 })
      Object.defineProperty(secondVideo, 'videoWidth', { configurable: true, value: 640 })
      Object.defineProperty(secondVideo, 'videoHeight', { configurable: true, value: 480 })
      fireEvent.loadedData(secondVideo)
      expect(captureSecondBtn).toBeEnabled()

      fireEvent.click(captureSecondBtn)

      await waitFor(() => expect(uploadSpy).toHaveBeenCalledTimes(2))
      expect(
        await screen.findByAltText('Ảnh xác thực khuôn mặt vừa chụp', undefined, { timeout: 5000 }),
      ).toHaveAttribute(
        'src',
        'https://r2.example.com/photo-retake.jpg',
      )
      expect(stopTrack).toHaveBeenCalledTimes(2)
    })

    it('keeps retake webcam stream active when getUserMedia resolves after a delayed tick', async () => {
      const stopTrack = vi.fn()
      const fakeStream = {
        getTracks: () => [{ stop: stopTrack }],
      } as unknown as MediaStream
      const deferred: { resolve: ((stream: MediaStream) => void) | null } = { resolve: null }
      const getUserMedia = vi
        .fn<() => Promise<MediaStream>>()
        .mockResolvedValueOnce(fakeStream)
        .mockImplementationOnce(
          () =>
            new Promise<MediaStream>((resolve) => {
              deferred.resolve = resolve
            }),
        )
      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        writable: true,
        value: { getUserMedia },
      })

      HTMLCanvasElement.prototype.getContext = vi.fn(() => ({ drawImage: vi.fn() }) as never)
      HTMLCanvasElement.prototype.toBlob = vi.fn((callback) => {
        callback(new Blob(['captured-jpeg'], { type: 'image/jpeg' }))
      })

      const ticket = createWritingOnlyTicket({ hasCheckInPhoto: false, requireCheckInPhoto: false })
      vi.spyOn(kioskExamService, 'getCurrentTicket').mockResolvedValue(ticket)
      vi.spyOn(kioskExamService, 'getTicketState').mockResolvedValue(createTicketState(ticket))
      vi.spyOn(kioskExamService, 'uploadCheckInPhoto').mockResolvedValueOnce({
        ticketId: ticket.id,
        hasCheckInPhoto: true,
        capturedAtUtc: '2026-12-07T08:05:30Z',
        sha256: '1'.repeat(64),
        previewUrl: 'https://r2.example.com/photo-first.jpg',
        previewExpiresAtUtc: '2026-12-07T08:10:30Z',
        contentType: 'image/jpeg',
        sizeBytes: 150000,
      })

      render(<OfficialExamPage />)

      const captureFirstBtn = await screen.findByRole('button', { name: 'Chụp ảnh' }, { timeout: 5000 })
      const firstVideo = screen.getByLabelText('Khung xem trước camera xác thực') as HTMLVideoElement
      Object.defineProperty(firstVideo, 'readyState', { configurable: true, value: 2 })
      Object.defineProperty(firstVideo, 'videoWidth', { configurable: true, value: 640 })
      Object.defineProperty(firstVideo, 'videoHeight', { configurable: true, value: 480 })
      fireEvent.canPlay(firstVideo)
      fireEvent.click(captureFirstBtn)

      await screen.findByAltText('Ảnh xác thực khuôn mặt vừa chụp', undefined, { timeout: 5000 })
      fireEvent.click(screen.getByRole('button', { name: 'Chụp lại' }))

      await waitFor(() => expect(getUserMedia).toHaveBeenCalledTimes(2))
      deferred.resolve?.(fakeStream)

      const captureSecondBtn = await screen.findByRole('button', { name: 'Chụp ảnh' }, { timeout: 5000 })
      expect(captureSecondBtn).toBeDisabled()
      expect(stopTrack).toHaveBeenCalledTimes(1)
    })

    it('lets student skip when webcam hangs on blank frame and requireCheckInPhoto=false', async () => {
      const stopTrack = vi.fn()
      const fakeStream = {
        getTracks: () => [{ stop: stopTrack }],
      } as unknown as MediaStream
      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        writable: true,
        value: { getUserMedia: vi.fn(async () => fakeStream) },
      })

      const ticket = createWritingOnlyTicket({ hasCheckInPhoto: false, requireCheckInPhoto: false })
      vi.spyOn(kioskExamService, 'getCurrentTicket').mockResolvedValue(ticket)
      vi.spyOn(kioskExamService, 'getTicketState').mockResolvedValue(createTicketState(ticket))
      const logSpy = vi.spyOn(kioskExamService, 'logAntiCheat').mockResolvedValue({
        id: 'log-cam-blank',
        clientEventId: 'evt-cam-blank',
        ticketId: ticket.id,
        shiftId: ticket.shiftId,
        studentId: ticket.studentId,
        studentCode: 'SE180123',
        studentName: 'Nguyễn Minh Quân',
        eventType: 'CAMERA_UNAVAILABLE_AT_CHECKIN',
        severity: 'low',
        details: 'CameraUnavailable',
        violationCount: 0,
        occurredAt: '2026-12-07T08:06:30Z',
        isLocked: false,
        maxViolations: 3,
        lockThreshold: 4,
        remainingStrikes: 4,
      })

      render(<OfficialExamPage />)

      await screen.findByLabelText('Khung xem trước camera xác thực')
      const skipBtn = await screen.findByRole('button', {
        name: /Bỏ qua \(máy lỗi \/ không có camera\)/i,
      })
      fireEvent.click(skipBtn)

      await waitFor(() => expect(stopTrack).toHaveBeenCalledTimes(1))
      await waitFor(() =>
        expect(logSpy).toHaveBeenCalledWith(
          expect.objectContaining({
            ticketId: ticket.id,
            eventType: 'CAMERA_UNAVAILABLE_AT_CHECKIN',
            severity: 'low',
          }),
          expect.any(Object),
        ),
      )
      expect(await screen.findByText('Đã ghi nhận thiếu camera')).toBeInTheDocument()
      expect(
        screen.getByRole('button', { name: 'Bắt đầu làm bài & Vào chế độ toàn màn hình' }),
      ).toBeEnabled()
    })

    it('stops webcam tracks immediately on unmount while streaming', async () => {
      const stopTrack = vi.fn()
      const fakeStream = {
        getTracks: () => [{ stop: stopTrack }],
      } as unknown as MediaStream
      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        writable: true,
        value: { getUserMedia: vi.fn(async () => fakeStream) },
      })

      const ticket = createWritingOnlyTicket({ hasCheckInPhoto: false, requireCheckInPhoto: false })
      vi.spyOn(kioskExamService, 'getCurrentTicket').mockResolvedValue(ticket)
      vi.spyOn(kioskExamService, 'getTicketState').mockResolvedValue(createTicketState(ticket))

      const { unmount } = render(<OfficialExamPage />)
      await screen.findByRole('button', { name: 'Chụp ảnh' })
      expect(stopTrack).not.toHaveBeenCalled()

      unmount()
      expect(stopTrack).toHaveBeenCalledTimes(1)
    })

    it('logs CAMERA_UNAVAILABLE_AT_CHECKIN (severity: low) and unblocks start on NotFoundError when requireCheckInPhoto=false', async () => {
      const notFoundError = Object.assign(new Error('Requested device not found'), {
        name: 'NotFoundError',
      })
      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        writable: true,
        value: { getUserMedia: vi.fn(async () => Promise.reject(notFoundError)) },
      })

      const ticket = createWritingOnlyTicket({ hasCheckInPhoto: false, requireCheckInPhoto: false })
      vi.spyOn(kioskExamService, 'getCurrentTicket').mockResolvedValue(ticket)
      vi.spyOn(kioskExamService, 'getTicketState').mockResolvedValue(createTicketState(ticket))
      const logSpy = vi.spyOn(kioskExamService, 'logAntiCheat').mockResolvedValue({
        id: 'log-cam-1',
        clientEventId: 'evt-cam-1',
        ticketId: ticket.id,
        shiftId: ticket.shiftId,
        studentId: ticket.studentId,
        studentCode: 'SE180123',
        studentName: 'Nguyễn Minh Quân',
        eventType: 'CAMERA_UNAVAILABLE_AT_CHECKIN',
        severity: 'low',
        details: 'NotFoundError',
        violationCount: 0,
        occurredAt: '2026-12-07T08:06:00Z',
        isLocked: false,
        maxViolations: 3,
        lockThreshold: 4,
        remainingStrikes: 4,
      })

      render(<OfficialExamPage />)

      const fallbackBtn = await screen.findByRole('button', {
        name: /Tiếp tục \(Ghi nhận thiếu camera để Giám thị kiểm tra trực tiếp\)/i,
      })
      const startBtn = screen.getByRole('button', {
        name: 'Bắt đầu làm bài & Vào chế độ toàn màn hình',
      })
      expect(startBtn).toBeDisabled()

      fireEvent.click(fallbackBtn)

      await waitFor(() =>
        expect(logSpy).toHaveBeenCalledWith(
          expect.objectContaining({
            ticketId: ticket.id,
            shiftId: ticket.shiftId,
            eventType: 'CAMERA_UNAVAILABLE_AT_CHECKIN',
            severity: 'low',
          }),
          expect.objectContaining({ deviceId: expect.stringMatching(/^WEB-KIOSK-/) }),
        ),
      )

      expect(await screen.findByText('Đã ghi nhận thiếu camera')).toBeInTheDocument()
      expect(startBtn).toBeEnabled()
      expect(screen.queryByText(/Vé thi đã bị khóa/)).not.toBeInTheDocument()
    })

    it('hard-blocks exam start and omits fallback button when requireCheckInPhoto=true and camera fails', async () => {
      const deniedError = Object.assign(new Error('Permission denied'), {
        name: 'NotAllowedError',
      })
      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        writable: true,
        value: { getUserMedia: vi.fn(async () => Promise.reject(deniedError)) },
      })

      const ticket = createWritingOnlyTicket({ hasCheckInPhoto: false, requireCheckInPhoto: true })
      vi.spyOn(kioskExamService, 'getCurrentTicket').mockResolvedValue(ticket)
      vi.spyOn(kioskExamService, 'getTicketState').mockResolvedValue(createTicketState(ticket))

      render(<OfficialExamPage />)

      expect(
        await screen.findByText(/Kỳ thi này bắt buộc chụp ảnh xác thực khuôn mặt trước khi vào làm bài/i),
      ).toBeInTheDocument()
      expect(
        screen.queryByRole('button', { name: /Tiếp tục \(Ghi nhận thiếu camera/i }),
      ).not.toBeInTheDocument()
      expect(
        screen.getByRole('button', { name: 'Bắt đầu làm bài & Vào chế độ toàn màn hình' }),
      ).toBeDisabled()
    })

    it('renders CheckInPhotoPreCheckCard and unblocks check-in after photo when Proctor marked IN_PROGRESS early with requireCheckInPhoto=true', async () => {
      const stopTrack = vi.fn()
      const fakeStream = {
        getTracks: () => [{ stop: stopTrack }],
      } as unknown as MediaStream
      const getUserMedia = vi.fn(async () => fakeStream)
      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        writable: true,
        value: { getUserMedia },
      })

      HTMLCanvasElement.prototype.getContext = vi.fn(() => ({ drawImage: vi.fn() }) as never)
      HTMLCanvasElement.prototype.toBlob = vi.fn((callback) => {
        callback(new Blob(['captured-jpeg'], { type: 'image/jpeg' }))
      })

      const ticket = createWritingOnlyTicket({
        status: 'IN_PROGRESS',
        deviceId: null,
        examStartedAt: null,
        hasCheckInPhoto: false,
        requireCheckInPhoto: true,
      })
      vi.spyOn(kioskExamService, 'getCurrentTicket').mockResolvedValue(ticket)
      vi.spyOn(kioskExamService, 'getTicketState').mockResolvedValue(createTicketState(ticket))
      vi.spyOn(kioskExamService, 'uploadCheckInPhoto').mockResolvedValue({
        ticketId: ticket.id,
        hasCheckInPhoto: true,
        capturedAtUtc: '2026-12-07T08:06:00Z',
        sha256: 'f'.repeat(64),
        previewUrl: 'https://r2.example.com/early-proctor-checkin.jpg',
        previewExpiresAtUtc: '2026-12-07T08:11:00Z',
        contentType: 'image/jpeg',
        sizeBytes: 140000,
      })

      render(<OfficialExamPage />)

      const videoEl = (await screen.findByLabelText(
        'Khung xem trước camera xác thực',
      )) as HTMLVideoElement
      const checkInBtn = screen.getByRole('button', {
        name: 'Khôi phục phiên / Gắn lại máy tính dự thi',
      })
      expect(checkInBtn).toBeDisabled()

      const captureBtn = screen.getByRole('button', { name: 'Chụp ảnh' })
      expect(captureBtn).toBeDisabled()
      // Nút "Thử mở lại camera" luôn sẵn sàng kể cả khi requireCheckInPhoto=true
      expect(screen.getByRole('button', { name: 'Thử mở lại camera' })).toBeEnabled()

      // Không fire sự kiện DOM -> xác minh interval 200ms tự phát hiện khung hình thật sẵn sàng
      Object.defineProperty(videoEl, 'readyState', { configurable: true, value: 2 })
      Object.defineProperty(videoEl, 'videoWidth', { configurable: true, value: 640 })
      Object.defineProperty(videoEl, 'videoHeight', { configurable: true, value: 480 })

      await waitFor(() => expect(captureBtn).toBeEnabled(), { timeout: 1000 })
      fireEvent.click(captureBtn)

      expect(await screen.findByText('Đã chụp ảnh xác thực')).toBeInTheDocument()
      expect(checkInBtn).toBeEnabled()
    })
  })

  describe('3. RBAC Staff Photo Viewers & TicketCheckInPhotoDialog', () => {
    it('opens the selected student check-in photo from the proctor details panel', async () => {
      vi.mocked(useAuth).mockReturnValue({
        user: {
          id: 'proctor-1',
          email: 'proctor@fpt.edu.vn',
          fullName: 'Giám thị 1',
          role: 'Proctor',
        },
        isAuthenticated: true,
      } as never)

      const attendance: ShiftAttendanceMonitor = {
        shiftId: 'shift-p-1',
        shiftName: 'Ca sáng',
        roomLab: 'Lab 201',
        shiftStatus: 'IN_PROGRESS',
        startTime: '2026-12-07T08:00:00Z',
        endTime: '2026-12-07T09:30:00Z',
        totalSeats: 2,
        assignedTicketsCount: 2,
        checkedInCount: 1,
        inProgressCount: 1,
        submittedCount: 0,
        suspendedCount: 0,
        seats: [
          {
            seatNumber: 1,
            isOccupied: true,
            ticketId: 'ticket-p-1',
            studentId: 'stu-1',
            studentCode: 'SE180001',
            fullName: 'Trần Anh Tuấn',
            ipAddress: null,
            deviceId: 'WIN-01',
            violationCount: 0,
            examCode: 'PRN231-01',
            status: 'IN_PROGRESS',
            isCheckedIn: true,
            isSuspended: false,
            suspensionReason: null,
            checkedInAt: '2026-12-07T08:01:00Z',
            submittedAt: null,
            hasCheckInPhoto: true,
            checkInPhotoCapturedAtUtc: '2026-12-07T08:00:45Z',
          },
          {
            seatNumber: 2,
            isOccupied: true,
            ticketId: 'ticket-p-2',
            studentId: 'stu-2',
            studentCode: 'SE180002',
            fullName: 'Lê Thu Hà',
            ipAddress: null,
            deviceId: null,
            violationCount: 0,
            examCode: 'PRN231-02',
            status: 'SCHEDULED',
            isCheckedIn: false,
            isSuspended: false,
            suspensionReason: null,
            checkedInAt: null,
            submittedAt: null,
            hasCheckInPhoto: false,
            checkInPhotoCapturedAtUtc: null,
          },
        ],
      }

      vi.spyOn(officialExamService, 'getShifts').mockResolvedValue([
        {
          id: 'shift-p-1',
          sessionId: 'sess-1',
          shiftName: 'Ca sáng',
          roomLab: 'Lab 201',
          startTime: '2026-12-07T08:00:00Z',
          endTime: '2026-12-07T09:30:00Z',
          proctorUserId: 'proctor-1',
          examinerUserId: 'ex-1',
          proctorName: 'Giám thị 1',
          examinerName: 'Giám khảo 1',
          status: 'in_progress',
        },
      ])
      vi.spyOn(officialExamService, 'getAntiCheatLogs').mockResolvedValue([])
      vi.spyOn(proctorService, 'getShiftAttendance').mockResolvedValue(attendance)
      const photoUrlSpy = vi.spyOn(officialExamService, 'getCheckInPhotoUrl').mockResolvedValue({
        ticketId: 'ticket-p-1',
        previewUrl: 'https://r2.example.com/proctor-preview.jpg',
        expiresAtUtc: '2026-12-07T08:06:00Z',
        capturedAtUtc: '2026-12-07T08:00:45Z',
        sha256: '1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef',
      })

      render(<MemoryRouter><ProctorAttendancePage /></MemoryRouter>)

      const viewPhoto = await screen.findByRole('button', { name: 'Xem ảnh điểm danh' })
      expect(photoUrlSpy).not.toHaveBeenCalled()

      fireEvent.click(viewPhoto)

      await waitFor(() =>
        expect(photoUrlSpy).toHaveBeenCalledWith('ticket-p-1', expect.any(AbortSignal)),
      )
      const dialog = await screen.findByRole('dialog')
      expect(within(dialog).getByText('Trần Anh Tuấn')).toBeInTheDocument()
      expect(within(dialog).getByAltText(/Ảnh xác thực khuôn mặt của Trần Anh Tuấn/i)).toHaveAttribute(
        'src',
        'https://r2.example.com/proctor-preview.jpg',
      )
      expect(within(dialog).getByText(/SHA-256: 1234567890ab…cdef/i)).toBeInTheDocument()
    })

    it('shows check-in photo badge and quick Xem ảnh action on ExaminationOfficerShiftMonitorPage', async () => {
      vi.spyOn(proctorService, 'getShiftAttendance').mockResolvedValue({
        shiftId: 'shift-eo-1',
        shiftName: 'Ca EO 1',
        roomLab: 'LAB-301',
        shiftStatus: 'in_progress',
        startTime: '2026-12-07T08:00:00Z',
        endTime: '2026-12-07T09:30:00Z',
        totalSeats: 24,
        assignedTicketsCount: 2,
        checkedInCount: 1,
        inProgressCount: 1,
        submittedCount: 0,
        suspendedCount: 0,
        seats: [
          {
            seatNumber: 1,
            isOccupied: true,
            ticketId: 'ticket-eo-1',
            studentId: 'stu-eo-1',
            studentCode: 'SE180101',
            fullName: 'Phạm Hoàng Nam',
            ipAddress: null,
            deviceId: 'WIN-EO-01',
            violationCount: 0,
            status: 'IN_PROGRESS',
            isCheckedIn: true,
            isSuspended: false,
            suspensionReason: null,
            checkedInAt: '2026-12-07T08:01:00Z',
            submittedAt: null,
            hasCheckInPhoto: true,
            checkInPhotoCapturedAtUtc: '2026-12-07T08:00:30Z',
          },
          {
            seatNumber: 2,
            isOccupied: true,
            ticketId: 'ticket-eo-2',
            studentId: 'stu-eo-2',
            studentCode: 'SE180102',
            fullName: 'Ngô Minh Tâm',
            ipAddress: null,
            deviceId: null,
            violationCount: 0,
            status: 'SCHEDULED',
            isCheckedIn: false,
            isSuspended: false,
            suspensionReason: null,
            checkedInAt: null,
            submittedAt: null,
            hasCheckInPhoto: false,
            checkInPhotoCapturedAtUtc: null,
          },
        ],
      })
      vi.spyOn(officialExamService, 'getAntiCheatLogs').mockResolvedValue([])
      vi.spyOn(officialExamService, 'getAuditEvidence').mockResolvedValue([])
      vi.spyOn(officialExamService, 'getShiftOverview').mockRejectedValue(new Error('not needed'))
      const photoUrlSpy = vi.spyOn(officialExamService, 'getCheckInPhotoUrl').mockResolvedValue({
        ticketId: 'ticket-eo-1',
        previewUrl: 'https://r2.example.com/eo-preview.jpg',
        expiresAtUtc: '2026-12-07T08:06:00Z',
        capturedAtUtc: '2026-12-07T08:00:30Z',
        sha256: 'c'.repeat(64),
      })

      render(
        <MemoryRouter initialEntries={['/examination-officer/monitor/shift-eo-1']}>
          <Routes>
            <Route
              path="/examination-officer/monitor/:shiftId"
              element={<ExaminationOfficerShiftMonitorPage />}
            />
          </Routes>
        </MemoryRouter>,
      )

      expect(await screen.findByText('SE180101')).toBeInTheDocument()
      expect(screen.getByText('Đã chụp ảnh')).toBeInTheDocument()
      expect(screen.getByText('Chưa có ảnh')).toBeInTheDocument()

      const viewBtns = screen.getAllByRole('button', { name: /Xem ảnh/i })
      expect(viewBtns).toHaveLength(1)
      fireEvent.click(viewBtns[0])

      await waitFor(() =>
        expect(photoUrlSpy).toHaveBeenCalledWith('ticket-eo-1', expect.any(AbortSignal)),
      )
      expect(
        await screen.findByAltText(/Ảnh xác thực khuôn mặt của Phạm Hoàng Nam/i),
      ).toHaveAttribute('src', 'https://r2.example.com/eo-preview.jpg')
    })

    it('shows check-in photo badge and Xem ảnh xác thực button inside AuditEvidencePage student panel', async () => {
      vi.mocked(useAuth).mockReturnValue({
        user: {
          id: 'lec-examiner-1',
          email: 'examiner@fpt.edu.vn',
          fullName: 'Giám khảo A',
          role: 'Instructor',
        },
        isAuthenticated: true,
      } as never)

      const evidenceItem: AuditEvidenceItem = {
        ticketId: 'ticket-aud-1',
        studentCode: 'SE180555',
        fullName: 'Đặng Gia Huy',
        seatNumber: 3,
        status: 'AI_GRADED',
        audioR2Url: null,
        audioHashSha256: null,
        transcriptWhisper: 'Em trình bày Clean Architecture.',
        aiScore: 7.5,
        confidenceScore: 0.62,
        isSuspicious: false,
        suspiciousReason: null,
        cotTrace: 'Ổn định.',
        finalScore: null,
        isLocked: false,
        hasCheckInPhoto: true,
        checkInPhotoCapturedAtUtc: '2026-12-07T08:02:00Z',
      }

      vi.spyOn(officialExamService, 'getShifts').mockResolvedValue([
        {
          id: 'shift-aud-1',
          sessionId: 'sess-aud-1',
          shiftName: 'Ca Hậu Kiểm',
          roomLab: 'Lab 303',
          startTime: '2026-12-07T08:00:00Z',
          endTime: '2026-12-07T09:30:00Z',
          proctorUserId: 'p-1',
          examinerUserId: 'lec-examiner-1',
          proctorName: 'GT 1',
          examinerName: 'Giám khảo A',
          status: 'completed',
        },
      ])
      vi.spyOn(officialExamService, 'getAuditEvidence').mockResolvedValue([evidenceItem])
      const photoUrlSpy = vi.spyOn(officialExamService, 'getCheckInPhotoUrl').mockResolvedValue({
        ticketId: 'ticket-aud-1',
        previewUrl: 'https://r2.example.com/audit-preview.jpg',
        expiresAtUtc: '2026-12-07T08:10:00Z',
        capturedAtUtc: '2026-12-07T08:02:00Z',
        sha256: 'd'.repeat(64),
      })

      render(
        <MemoryRouter initialEntries={['/lecturer/audit-evidence?shiftId=shift-aud-1']}>
          <Routes>
            <Route path="/lecturer/audit-evidence" element={<AuditEvidencePage />} />
          </Routes>
        </MemoryRouter>,
      )

      const viewPhotoBtn = await screen.findByRole('button', { name: /Xem ảnh xác thực/i })
      fireEvent.click(viewPhotoBtn)

      await waitFor(() =>
        expect(photoUrlSpy).toHaveBeenCalledWith('ticket-aud-1', expect.any(AbortSignal)),
      )
      expect(
        await screen.findByAltText(/Ảnh xác thực khuôn mặt của Đặng Gia Huy/i),
      ).toHaveAttribute('src', 'https://r2.example.com/audit-preview.jpg')
    })

    it('renders RFC 7807 403 and 404 error states with Retry inside TicketCheckInPhotoDialog', async () => {
      const fetchPhotoUrl = vi
        .fn()
        .mockRejectedValueOnce({ status: 403, detail: 'Forbidden' })
        .mockRejectedValueOnce({ status: 404, detail: 'Not found' })
        .mockResolvedValueOnce({
          ticketId: 'ticket-err-1',
          previewUrl: 'https://r2.example.com/recovered.jpg',
          expiresAtUtc: '2026-12-07T08:20:00Z',
          capturedAtUtc: '2026-12-07T08:00:00Z',
          sha256: 'e'.repeat(64),
        })

      render(
        <TicketCheckInPhotoDialog
          open
          target={{
            ticketId: 'ticket-err-1',
            studentCode: 'SE180999',
            fullName: 'SV Test Lỗi',
            seatNumber: 9,
          }}
          onClose={vi.fn()}
          fetchPhotoUrl={fetchPhotoUrl}
        />,
      )

      expect(
        await screen.findByText(/Bạn không có quyền xem ảnh xác thực của thí sinh này/i),
      ).toBeInTheDocument()

      fireEvent.click(screen.getByRole('button', { name: /Thử lại/i }))
      expect(
        await screen.findByText(/Vé thi này chưa có ảnh xác thực khuôn mặt/i),
      ).toBeInTheDocument()

      fireEvent.click(screen.getByRole('button', { name: /Thử lại/i }))
      expect(
        await screen.findByAltText(/Ảnh xác thực khuôn mặt của SV Test Lỗi/i),
      ).toHaveAttribute('src', 'https://r2.example.com/recovered.jpg')
    })

    it('guards against displaying stale photo from previous ticket when caller switches target without key', async () => {
      let resolveTicketB: ((value: {
        ticketId: string
        previewUrl: string
        expiresAtUtc: string
        capturedAtUtc: string
        sha256: string
      }) => void) | null = null

      const fetchPhotoUrl = vi.fn((ticketId: string) => {
        if (ticketId === 'ticket-A') {
          return Promise.resolve({
            ticketId: 'ticket-A',
            previewUrl: 'https://r2.example.com/ticket-a.jpg',
            expiresAtUtc: '2026-12-07T08:20:00Z',
            capturedAtUtc: '2026-12-07T08:00:00Z',
            sha256: 'a'.repeat(64),
          })
        }
        return new Promise<{
          ticketId: string
          previewUrl: string
          expiresAtUtc: string
          capturedAtUtc: string
          sha256: string
        }>((resolve) => {
          resolveTicketB = resolve
        })
      })

      const { rerender } = render(
        <TicketCheckInPhotoDialog
          open
          target={{
            ticketId: 'ticket-A',
            studentCode: 'SE180001',
            fullName: 'Sinh viên A',
            seatNumber: 1,
          }}
          onClose={vi.fn()}
          fetchPhotoUrl={fetchPhotoUrl}
        />,
      )

      expect(
        await screen.findByAltText(/Ảnh xác thực khuôn mặt của Sinh viên A/i),
      ).toHaveAttribute('src', 'https://r2.example.com/ticket-a.jpg')

      rerender(
        <TicketCheckInPhotoDialog
          open
          target={{
            ticketId: 'ticket-B',
            studentCode: 'SE180002',
            fullName: 'Sinh viên B',
            seatNumber: 2,
          }}
          onClose={vi.fn()}
          fetchPhotoUrl={fetchPhotoUrl}
        />,
      )

      expect(screen.queryByRole('img')).not.toBeInTheDocument()
      expect(screen.getByText(/Đang tải ảnh xác thực từ máy chủ lưu trữ/i)).toBeInTheDocument()

      await waitFor(() => expect(resolveTicketB).not.toBeNull())
      resolveTicketB!({
        ticketId: 'ticket-B',
        previewUrl: 'https://r2.example.com/ticket-b.jpg',
        expiresAtUtc: '2026-12-07T08:25:00Z',
        capturedAtUtc: '2026-12-07T08:05:00Z',
        sha256: 'b'.repeat(64),
      })

      expect(
        await screen.findByAltText(/Ảnh xác thực khuôn mặt của Sinh viên B/i),
      ).toHaveAttribute('src', 'https://r2.example.com/ticket-b.jpg')
    })
  })
})
