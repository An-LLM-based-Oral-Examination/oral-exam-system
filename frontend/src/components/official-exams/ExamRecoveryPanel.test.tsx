import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import apiClient from '@/services/api.client'
import { ExamRecoveryPanel } from './ExamRecoveryPanel'

vi.mock('@/services/api.client', () => ({ default: { get: vi.fn(), post: vi.fn() } }))

const incident = {
  id: 'incident',
  kind: 'SESSION_INTERRUPTED',
  detectedAt: '2026-12-20T10:30:00Z',
  reportedAt: '2026-12-20T10:31:00Z',
  status: 'OPEN',
  history: [],
}
const row = {
  ticketId: 'ticket',
  studentId: 'student',
  seatNumber: 2,
  status: 'IN_PROGRESS',
  pendingCount: 0,
  lastSyncAt: '2026-12-20T10:31:00Z',
  incidents: [incident],
}

function show(officer = false, started = false) {
  const onBlock = vi.fn()
  render(
    <ExamRecoveryPanel
      shiftId="shift"
      officer={officer}
      live={false}
      seats={
        started
          ? [
              {
                ticketId: 'ticket',
                examStartedAt: incident.detectedAt,
              } as import('@/types/proctor.types').ProctorSeatItem,
            ]
          : []
      }
      onBlock={onBlock}
    />,
  )
  fireEvent.click(screen.getByText('Nhận bài và sự cố', { exact: false }))
  return onBlock
}

describe('Đối soát bài nộp', () => {
  beforeEach(() => {
    vi.resetAllMocks()
  })
  it('does not expose recording history or request it for proctors', async () => {
    vi.mocked(apiClient.get).mockResolvedValue({ data: [row] })
    show()
    await screen.findByText('Chuyển Khảo thí')
    expect(screen.queryByRole('button', { name: 'Lịch sử ghi âm' })).toBeNull()
    expect(apiClient.get).toHaveBeenCalledTimes(1)
  })

  it('loads only the selected seat on demand and keeps history independent of room refresh', async () => {
    const second = { ...row, ticketId: 'next', seatNumber: 3 }
    const room = { data: [row, second] }
    vi.mocked(apiClient.get)
      .mockResolvedValueOnce(room)
      .mockResolvedValueOnce({
        data: [{
          submissionId: 'answer',
          questionOrder: 4,
          itemOrder: 2,
          followUpIndex: 0,
          recordingCount: 2,
          selectedTakeNumber: 1,
          finalized: true,
          legacy: false,
          acceptedAtUtc: incident.reportedAt,
          takes: [{ number: 1, clientRecordedAtUtc: incident.detectedAt }, { number: 2, clientRecordedAtUtc: null }],
        }],
      })
      .mockResolvedValueOnce(room)
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValueOnce({ data: [] })
    show(true)
    const toggle = await screen.findByRole('button', { name: 'Lịch sử ghi âm' })
    expect(apiClient.get).toHaveBeenCalledTimes(1)
    fireEvent.click(toggle)
    await screen.findByText(/Đã chốt lượt 1\/2/)
    expect(apiClient.get).toHaveBeenLastCalledWith(
      '/official-exams/shifts/shift/tickets/ticket/recording-history', expect.anything(),
    )
    expect(screen.getByText(/Giờ do máy thi báo/)).toHaveTextContent('Lượt 2 (không có giờ)')
    expect(screen.getByText(/Máy chủ nhận/)).toBeInTheDocument()
    fireEvent.click(screen.getByLabelText('Tải lại tình trạng nhận bài'))
    await waitFor(() => expect(apiClient.get).toHaveBeenCalledTimes(3))
    fireEvent.click(screen.getByRole('button', { name: /Ghế 3/ }))
    expect(screen.queryByText(/Đã chốt lượt/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Lịch sử ghi âm' }))
    await screen.findByText('Không tải được lịch sử ghi âm.')
    expect(apiClient.get).toHaveBeenLastCalledWith(
      '/official-exams/shifts/shift/tickets/next/recording-history', expect.anything(),
    )
    fireEvent.click(screen.getByText('Thử lại'))
    await screen.findByText(/Chưa có nhật ký ghi âm/)
  })
  it.each([true, false])(
    'never offers a direct grant even for old tickets (%s)',
    async (officer) => {
      vi.mocked(apiClient.get).mockResolvedValue({
        data: [{ ...row, incidents: [{ ...incident, kind: 'RECORDING_REFUND' }] }],
      })
      show(officer)
      await screen.findByText(/Xin hoàn lượt/)
      expect(screen.queryByText('Cấp một lượt ghi âm')).toBeNull()
    },
  )
  it.each([true, false])(
    'forwards interrupted sessions from the room with a reason, existing report %s',
    async (existing) => {
      vi.mocked(apiClient.get)
        .mockResolvedValueOnce({
          data: [
            {
              ...row,
              resumeState: existing ? 'HOLD' : 'ACTIVE',
              incidents: existing ? [incident] : [],
            },
          ],
        })
        .mockResolvedValue({
          data: [
            { ...row, resumeState: 'HOLD', incidents: [{ ...incident, status: 'FORWARDED' }] },
          ],
        })
      const onBlock = show(false, true)
      fireEvent.click(await screen.findByText('Chuyển Khảo thí'))
      expect(screen.queryByText('Cho thi tiếp')).toBeNull()
      expect(screen.getByText('Xác nhận')).toBeDisabled()
      fireEvent.change(screen.getByRole('textbox'), { target: { value: '  Mic ngắt  ' } })
      fireEvent.click(screen.getByText('Xác nhận'))
      expect(apiClient.post).toHaveBeenCalledWith(
        existing
          ? '/official-exams/recovery/incident/decision'
          : '/official-exams/shifts/shift/recovery/report',
        existing
          ? { action: 'FORWARD', reason: 'Mic ngắt' }
          : { ticketId: 'ticket', reason: 'Mic ngắt' },
      )
      await screen.findByText('Chờ Khảo thí duyệt')
      expect(screen.queryByText('Cho thi tiếp')).toBeNull()
      expect(onBlock).toHaveBeenLastCalledWith(
        expect.objectContaining({
          blockedDevices: new Set(['ticket']),
          receivedCount: 0,
          delivery: new Map([['ticket', 'Chờ Khảo thí duyệt']]),
        }),
      )
    },
  )
  it.each([
    ['Cho thi tiếp', 'APPROVE_RESUME'],
    ['Từ chối và giữ khóa', 'DENY_RESUME'],
  ])('only lets officers decide forwarded requests (%s)', async (label, action) => {
    vi.mocked(apiClient.get)
      .mockResolvedValueOnce({ data: [{ ...row, resumeState: 'HOLD' }] })
      .mockResolvedValue({
        data: [
          {
            ...row,
            resumeState: 'HOLD',
            incidents: [
              {
                ...incident,
                status: 'FORWARDED',
                history: [
                  {
                    actorId: 'p',
                    at: incident.reportedAt,
                    action: 'FORWARD',
                    reason: 'Thiết bị tắt',
                  },
                ],
              },
            ],
          },
        ],
      })
    show(true)
    await screen.findByText('Chờ Giám thị xác minh')
    expect(screen.queryByText(label)).toBeNull()
    expect(screen.queryByText('Đánh dấu đã xử lý')).toBeNull()
    fireEvent.click(screen.getByLabelText('Tải lại tình trạng nhận bài'))
    await screen.findByText(/Giám thị ghi nhận · Thiết bị tắt/)
    fireEvent.click(screen.getByText(label))
    expect(screen.getByText('Xác nhận')).toBeDisabled()
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Đã đối chiếu' } })
    fireEvent.click(screen.getByText('Xác nhận'))
    expect(apiClient.post).toHaveBeenCalledWith('/official-exams/recovery/incident/decision', {
      action,
      reason: 'Đã đối chiếu',
    })
    await screen.findByText(label)
  })
  it('allows sync only without offering resumption, and accepts legacy null state', async () => {
    vi.mocked(apiClient.get).mockResolvedValue({
      data: [
        { ...row, resumeState: 'SYNC_ONLY', incidents: [] },
        { ...row, ticketId: 'old', resumeState: null, incidents: [] },
      ],
    })
    const onBlock = show(false, true)
    await screen.findByText('Chỉ đồng bộ bài đã khóa')
    expect(screen.queryByText('Chuyển Khảo thí')).toBeNull()
    expect(onBlock).toHaveBeenLastCalledWith(expect.objectContaining({ receivedCount: 0 }))
  })
  it('shows compensation once resumed', async () => {
    vi.mocked(apiClient.get).mockResolvedValue({
      data: [
        {
          ...row,
          resumeState: 'ACTIVE',
          incidents: [
            {
              ...incident,
              status: 'RESUMED',
              compensationSeconds: 210,
              history: [{ actorId: 's', action: 'RESUME', at: incident.reportedAt, reason: 'ok' }],
            },
          ],
        },
      ],
    })
    show(true)
    await screen.findByText('Đã bù 3 phút 30 giây')
    expect(screen.getByText(/Sinh viên vào lại/)).toBeInTheDocument()
    expect(screen.queryByText('Cho thi tiếp')).toBeNull()
  })

  it('does not report submitted as received while upload is pending', async () => {
    vi.mocked(apiClient.get)
      .mockResolvedValueOnce({
        data: [{ ...row, status: 'SUBMITTED', pendingCount: 1, incidents: [] }],
      })
      .mockResolvedValue({ data: [{ ...row, status: 'SUBMITTED', incidents: [] }] })
    const onBlock = show()
    await screen.findByText('Chờ đồng bộ 1 mục')
    expect(screen.queryByText('Đã nhận bài')).toBeNull()
    fireEvent.click(screen.getByLabelText('Tải lại tình trạng nhận bài'))
    await screen.findByText('Đã nhận bài')
    expect(onBlock).toHaveBeenLastCalledWith({
      shiftId: 'shift',
      reason: '',
      blockedDevices: new Set(),
      receivedCount: 1,
      delivery: new Map([['ticket', 'Đã nhận bài']]),
    })
  })
  it.each([true, false])('limits late approval to officers (officer=%s)', async (officer) => {
    vi.mocked(apiClient.get).mockResolvedValue({
      data: [{ ...row, incidents: [{ ...incident, kind: 'SYNC_TIMEOUT' }] }],
    })
    show(officer)
    await screen.findByText(/Quá hạn đồng bộ/)
    expect(Boolean(screen.queryByText('Cho phép gửi trễ'))).toBe(officer)
    expect(screen.queryByText('Cấp một lượt ghi âm')).toBeNull()
  })
  it('blocks closure on an invalid recovery snapshot', async () => {
    vi.mocked(apiClient.get).mockResolvedValue({ data: [{ ...row, pendingCount: -2 }] })
    const onBlock = show(true)
    await waitFor(() =>
      expect(onBlock).toHaveBeenCalledWith({
        shiftId: 'shift',
        reason: expect.stringContaining('Chưa xác minh'),
        blockedDevices: null,
      }),
    )
  })
})

it('prioritizes incidents in a 24-seat room and only exposes one decision form', async () => {
  const data = Array.from({ length: 24 }, (_, index) => ({
    ...row,
    ticketId: 't' + index,
    seatNumber: index + 1,
    studentId: 'student' + index,
    lastSyncAt: null,
    incidents: index >= 22 ? [{ ...incident, id: 'i' + index }] : [],
  }))
  vi.mocked(apiClient.get).mockResolvedValue({ data })
  show()
  const list = await screen.findByRole('group', { name: 'Danh sách ghế' })
  expect(list.querySelectorAll('button')).toHaveLength(24)
  expect(list.querySelector('button')).toHaveTextContent('Ghế 23')
  expect(screen.getAllByText('Chuyển Khảo thí')).toHaveLength(1)
  fireEvent.change(screen.getByLabelText('Lọc tình trạng nhận bài'), {
    target: { value: 'attention' },
  })
  expect(list.querySelectorAll('button')).toHaveLength(2)
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '24' } })
  expect(list.querySelectorAll('button')).toHaveLength(1)
  expect(list.querySelector('button')).toHaveTextContent('Ghế 24')
})
