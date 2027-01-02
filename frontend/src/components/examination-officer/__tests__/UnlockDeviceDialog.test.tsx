import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { UnlockDeviceDialog } from '../UnlockDeviceDialog'
import { officialExamService } from '@/services/officialExam.service'

vi.mock('@/services/officialExam.service', () => ({
  officialExamService: {
    unlockTicketDevice: vi.fn(),
  },
}))

const sampleTarget = {
  ticketId: 'ticket-1',
  studentCode: 'SE170001',
  fullName: 'Nguyễn Văn A',
  seatNumber: 4,
  deviceId: 'BYOD-LAPTOP-ABC12345',
  hasStartedExam: false,
  requireDeviceChange: true,
}

describe('UnlockDeviceDialog (EO-only BYOD Device Unlock)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('enforces 10-500 char reason with live counter and submits valid unlock request for pre-start ticket without reconciliation checkbox', async () => {
    vi.mocked(officialExamService.unlockTicketDevice).mockResolvedValue({
      ticketId: 'ticket-1',
      shiftId: 'shift-1',
      studentCode: 'SE170001',
      seatNumber: 4,
      previousDeviceId: 'BYOD-LAPTOP-ABC12345',
      deviceUnlockCount: 1,
      unlockedBy: 'eo-1',
      unlockedAt: '2026-11-20T08:15:00.000Z',
      reason: 'Laptop cá nhân bị sập nguồn, chuyển máy dự phòng Lab 301.',
    })

    const onClose = vi.fn()
    const onUnlocked = vi.fn()
    render(
      <UnlockDeviceDialog open target={sampleTarget} onClose={onClose} onUnlocked={onUnlocked} />,
    )

    expect(
      screen.getByRole('checkbox', { name: /Máy cũ hỏng hoàn toàn, không thể truy cập/ }),
    ).not.toBeChecked()
    expect(screen.getByText('0/500')).toBeInTheDocument()
    const textarea = screen.getByLabelText(/Lý do đổi máy/)
    fireEvent.change(textarea, { target: { value: 'Quá ngắn' } })
    expect(screen.getByText('8/500')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /Đổi máy thi/ }))
    expect(await screen.findByText('Lý do đổi máy cần ít nhất 10 ký tự.')).toBeInTheDocument()
    expect(officialExamService.unlockTicketDevice).not.toHaveBeenCalled()

    const validReason = 'Laptop cá nhân bị sập nguồn, chuyển máy dự phòng Lab 301.'
    fireEvent.change(textarea, { target: { value: validReason } })
    fireEvent.click(screen.getByRole('button', { name: /Đổi máy thi/ }))

    await waitFor(() =>
      expect(officialExamService.unlockTicketDevice).toHaveBeenCalledWith(
        'ticket-1',
        validReason,
        false,
        true,
      ),
    )
    expect(onUnlocked).toHaveBeenCalledTimes(1)
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('displays RFC 7807 409 Conflict error inline when ticket is already submitted or locked', async () => {
    vi.mocked(officialExamService.unlockTicketDevice).mockRejectedValue({
      status: 409,
      detail: 'Không thể mở khóa thiết bị cho vé thi đã nộp bài hoặc đã bị khóa điểm.',
    })

    const onClose = vi.fn()
    render(<UnlockDeviceDialog open target={sampleTarget} onClose={onClose} onUnlocked={vi.fn()} />)

    fireEvent.change(screen.getByLabelText(/Lý do đổi máy/), {
      target: { value: 'Yêu cầu mở khóa khi vé thi đã hoàn tất nộp bài.' },
    })
    fireEvent.click(screen.getByRole('button', { name: /Đổi máy thi/ }))

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Không thể mở khóa thiết bị cho vé thi đã nộp bài hoặc đã bị khóa điểm.',
    )
    expect(onClose).not.toHaveBeenCalled()
  })

  it('requires data reconciliation confirmation checkbox for post-start tickets and submits true when checked', async () => {
    vi.mocked(officialExamService.unlockTicketDevice).mockResolvedValue({
      ticketId: 'ticket-1',
      shiftId: 'shift-1',
      studentCode: 'SE170001',
      seatNumber: 4,
      previousDeviceId: 'BYOD-LAPTOP-ABC12345',
      deviceUnlockCount: 1,
      unlockedBy: 'eo-1',
      unlockedAt: '2026-11-20T08:20:00.000Z',
      reason: 'Máy cũ mất nguồn giữa ca, đã đối soát dữ liệu cùng Giám thị.',
    })

    const onClose = vi.fn()
    const onUnlocked = vi.fn()
    render(
      <UnlockDeviceDialog
        open
        target={{
          ...sampleTarget,
          hasStartedExam: true,
        }}
        onClose={onClose}
        onUnlocked={onUnlocked}
      />,
    )

    const checkbox = screen.getByRole('checkbox', {
      name: 'Đã đối soát bài làm trên máy cũ với Giám thị.',
    })
    expect(checkbox).not.toBeChecked()
    const validReason = 'Máy cũ mất nguồn giữa ca, đã đối soát dữ liệu cùng Giám thị.'
    fireEvent.change(screen.getByLabelText(/Lý do đổi máy/), {
      target: { value: validReason },
    })
    fireEvent.click(screen.getByRole('button', { name: /Đổi máy thi/ }))

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Vui lòng xác nhận đã đối soát bài làm trên máy cũ.',
    )
    expect(officialExamService.unlockTicketDevice).not.toHaveBeenCalled()

    fireEvent.click(checkbox)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /Đổi máy thi/ }))

    await waitFor(() =>
      expect(officialExamService.unlockTicketDevice).toHaveBeenCalledWith(
        'ticket-1',
        validReason,
        true,
        true,
      ),
    )
    expect(onUnlocked).toHaveBeenCalledTimes(1)
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('displays RFC 7807 422/409 inline error when backend rejects post-start device unlock', async () => {
    vi.mocked(officialExamService.unlockTicketDevice).mockRejectedValue({
      status: 422,
      code: 'PENDING_ANSWERS_OR_SYNC_TIMEOUT',
      detail:
        'Máy cũ vẫn còn dữ liệu bài làm chưa đồng bộ xong (SYNC_TIMEOUT). Không thể mở khóa đổi thiết bị.',
    })

    const onClose = vi.fn()
    render(
      <UnlockDeviceDialog
        open
        target={{
          ...sampleTarget,
          hasStartedExam: true,
        }}
        onClose={onClose}
        onUnlocked={vi.fn()}
      />,
    )

    fireEvent.change(screen.getByLabelText(/Lý do đổi máy/), {
      target: { value: 'Đổi sang máy dự phòng sau khi thí sinh báo sập nguồn.' },
    })
    fireEvent.click(
      screen.getByRole('checkbox', {
        name: /Đã đối soát bài làm trên máy cũ/,
      }),
    )
    fireEvent.click(screen.getByRole('button', { name: /Đổi máy thi/ }))

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Máy cũ vẫn còn dữ liệu bài làm chưa đồng bộ xong (SYNC_TIMEOUT). Không thể mở khóa đổi thiết bị.',
    )
    expect(onClose).not.toHaveBeenCalled()
  })

  it('keeps the current device and skips reconciliation after start, including pending retries', async () => {
    const submit = vi.mocked(officialExamService.unlockTicketDevice)
    submit.mockImplementation(() => new Promise(() => {}))
    render(
      <UnlockDeviceDialog
        open
        target={{ ...sampleTarget, requireDeviceChange: false, hasStartedExam: true }}
        onClose={vi.fn()}
        onUnlocked={vi.fn()}
      />,
    )
    expect(screen.queryByRole('radio')).not.toBeInTheDocument()
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
    const field = screen.getByLabelText(/Lý do mở khóa/)
    expect(field).toHaveAttribute('maxlength', '500')
    fireEvent.change(field, { target: { value: '   Khôi phục máy cũ   ' } })
    const button = screen.getByRole('button', { name: 'Mở khóa máy' })
    fireEvent.click(button)
    fireEvent.click(button)
    expect(submit).toHaveBeenCalledExactlyOnceWith('ticket-1', 'Khôi phục máy cũ', false, false)
    expect(button).toBeDisabled()
  })

  it('requires explicit dead-device confirmation and sends the replacement flag for a fully broken device', async () => {
    vi.mocked(officialExamService.unlockTicketDevice).mockResolvedValue({
      ticketId: 'ticket-1',
      shiftId: 'shift-1',
      studentCode: 'SE170001',
      seatNumber: 4,
      previousDeviceId: 'BYOD-LAPTOP-ABC12345',
      deviceUnlockCount: 1,
      unlockedBy: 'eo-1',
      unlockedAt: '2026-11-20T08:15:00.000Z',
      reason: 'Máy cũ hỏng nguồn hoàn toàn, chuyển sang thiết bị dự phòng.',
      deadDeviceReplaced: true,
      freezeApplied: true,
      reconciliation05ARequired: true,
    })

    render(
      <UnlockDeviceDialog
        open
        target={sampleTarget}
        onClose={vi.fn()}
        onUnlocked={vi.fn()}
      />,
    )

    const reason = screen.getByLabelText(/Lý do đổi máy/)
    fireEvent.change(reason, { target: { value: 'Máy đã hỏng.' } })
    fireEvent.click(screen.getByRole('checkbox', { name: /Máy cũ hỏng hoàn toàn/ }))
    expect(screen.getByText(/Lý do cần tối thiểu 15 ký tự/)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /Đổi máy thi/ }))
    expect(await screen.findByText(/cần ít nhất 15 ký tự/)).toBeInTheDocument()
    expect(officialExamService.unlockTicketDevice).not.toHaveBeenCalled()

    const validReason = 'Máy cũ hỏng nguồn hoàn toàn, chuyển sang thiết bị dự phòng.'
    fireEvent.change(reason, { target: { value: validReason } })
    fireEvent.click(screen.getByRole('button', { name: /Đổi máy thi/ }))

    await waitFor(() =>
      expect(officialExamService.unlockTicketDevice).toHaveBeenCalledWith(
        'ticket-1',
        validReason,
        false,
        true,
        true,
      ),
    )
  })
})
