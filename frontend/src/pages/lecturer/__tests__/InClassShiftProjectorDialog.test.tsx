import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { InClassShiftProjectorDialog } from '../InClassShiftProjectorDialog'
import { inClassShiftService } from '@/services/inClassShift.service'

vi.mock('@/services/inClassShift.service', () => ({
  inClassShiftService: {
    getShift: vi.fn(),
    getActivePassword: vi.fn(),
  },
}))

describe('InClassShiftProjectorDialog M5-5 gracePeriod & clock-drift immunity', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(inClassShiftService.getShift).mockResolvedValue({
      id: 'shift-otp-1',
      classId: 'cls-1',
      className: 'PRN231 - SE1801',
      courseCode: 'PRN231',
      title: 'Ca kiểm tra OTP',
      description: '',
      status: 'ACTIVE',
      startTime: '2026-11-20T08:00:00Z',
      durationMinutes: 60,
      examDurationMinutes: 20,
      questionCount: 2,
      hasFollowUp: false,
      maxFollowUpQuestions: 0,
      isAutoPublishGrades: false,
      questionPoolMode: 'ALL_COURSE_BANK',
      selectedDifficulties: ['easy'],
      selectedCloIds: [],
      passwordRotationSeconds: 300,
      gracePeriodSeconds: 45,
      joinedCount: 0,
      submittedCount: 0,
      createdAt: '2026-11-20T07:50:00Z',
    })
  })

  afterEach(() => {
    vi.useRealTimers()
    cleanup()
  })

  it('displays Grace 45s and counts down using remainingSeconds without spamming getActivePassword under +300s client clock drift', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    // Đồng hồ client chạy nhanh hơn expiresAt trên server 300 giây
    const clientNow = new Date('2026-11-20T08:10:00Z')
    vi.setSystemTime(clientNow)

    vi.mocked(inClassShiftService.getActivePassword)
      .mockResolvedValueOnce({
        shiftId: 'shift-otp-1',
        currentOtpCode: '654321',
        generatedAt: '2026-11-20T08:00:00Z',
        expiresAt: '2026-11-20T08:05:00Z',
        gracePeriodSeconds: 45,
        remainingSeconds: 5,
        previousOtpCode: null,
      })
      .mockResolvedValue({
        shiftId: 'shift-otp-1',
        currentOtpCode: '999888',
        generatedAt: '2026-11-20T08:05:00Z',
        expiresAt: '2026-11-20T08:10:00Z',
        gracePeriodSeconds: 45,
        remainingSeconds: 300,
        previousOtpCode: null,
      })

    render(
      <InClassShiftProjectorDialog
        open
        shiftId="shift-otp-1"
        onClose={vi.fn()}
      />,
    )

    expect(await screen.findByText('654321')).toBeInTheDocument()
    expect(screen.getByText('Gia hạn 45s')).toBeInTheDocument()
    expect(screen.getByText('00:05')).toBeInTheDocument()
    expect(inClassShiftService.getActivePassword).toHaveBeenCalledTimes(1)

    // Qua 3 giây: vẫn đếm từ 00:05 -> 00:02 và KHÔNG gọi lại API dù expiresAt < Date.now()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_000)
    })
    expect(screen.getByText('00:02')).toBeInTheDocument()
    expect(inClassShiftService.getActivePassword).toHaveBeenCalledTimes(1)

    // Qua thêm 2 giây (hết 5 giây remainingSeconds): gọi refresh đúng 1 lần -> 999888
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2_100)
    })
    await waitFor(() => {
      expect(inClassShiftService.getActivePassword).toHaveBeenCalledTimes(2)
      expect(screen.getByText('999888')).toBeInTheDocument()
    })
  })
})
