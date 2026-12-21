import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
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

function show(officer = false, started = false, live = true) {
  const onBlock = vi.fn()
  render(
    <ExamRecoveryPanel
      shiftId="shift"
      officer={officer}
      live={live}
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
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-20T10:31:15Z'))
  })
  it('keeps a 24-seat incident decision attached to the selected ticket only', async () => {
    const data = Array.from({ length: 24 }, (_, i) => ({
      ...row,
      ticketId: 'T' + (i + 1),
      seatNumber: i + 1,
      resumeState: 'HOLD',
      incidents: [{ ...incident, id: 'I' + i, status: i === 11 ? 'FORWARDED' : 'OPEN' }],
    }))
    vi.mocked(apiClient.get).mockResolvedValue({ data })
    const target = document.createElement('div')
    const block = vi.fn()
    const panel = (ticketId: string) => (
      <ExamRecoveryPanel
        shiftId="shift"
        officer
        live
        seats={[]}
        onBlock={block}
        focus={{ target, ticketId }}
      />
    )
    const { rerender } = render(panel('T5'))
    await waitFor(() => expect(target.textContent).toContain('Chờ Giám thị xác minh'))
    expect(target.textContent).not.toContain('Cho thi tiếp')
    expect(block.mock.lastCall?.[0].forwarded.size).toBe(1)
    rerender(panel('T12'))
    expect(target.textContent).toContain('Cho thi tiếp')
    expect(target.textContent).toContain('Từ chối và giữ khóa')
    rerender(panel('T24'))
    expect(target.textContent).not.toContain('Cho thi tiếp')
    expect(apiClient.get).toHaveBeenCalledTimes(1)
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
        data: [
          {
            submissionId: 'answer',
            questionOrder: 4,
            itemOrder: 2,
            followUpIndex: 0,
            recordingCount: 2,
            selectedTakeNumber: 1,
            finalized: true,
            legacy: false,
            acceptedAtUtc: incident.reportedAt,
            takes: [
              { number: 1, clientRecordedAtUtc: incident.detectedAt },
              { number: 2, clientRecordedAtUtc: null },
            ],
          },
        ],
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
      '/official-exams/shifts/shift/tickets/ticket/recording-history',
      expect.anything(),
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
      '/official-exams/shifts/shift/tickets/next/recording-history',
      expect.anything(),
    )
    fireEvent.click(screen.getByText('Thử lại'))
    await screen.findByText(/Chưa có nhật ký ghi âm/)
  })
  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })
  it.each([
    { officer: false, kind: 'RECORDING_INTERRUPTED', resumeState: null },
    { officer: false, kind: 'RECORDING_REFUND', resumeState: 'ACTIVE' },
    { officer: true, kind: 'RECORDING_INTERRUPTED', resumeState: 'ACTIVE' },
    { officer: true, kind: 'RECORDING_REFUND', resumeState: null },
  ] as const)(
    'allows GRANT_RECORDING when officer=$officer, kind=$kind, resumeState=$resumeState',
    async ({ officer, kind, resumeState }) => {
      vi.mocked(apiClient.get)
        .mockResolvedValueOnce({
          data: [{ ...row, resumeState, incidents: [{ ...incident, kind }] }],
        })
        .mockResolvedValue({
          data: [
            {
              ...row,
              resumeState,
              incidents: [{ ...incident, kind, status: 'RECORDING_GRANTED' }],
            },
          ],
        })
      vi.mocked(apiClient.post).mockResolvedValue({ data: undefined })
      show(officer)
      if (!officer) {
        await screen.findByText(/Chờ xử lý/)
        expect(screen.queryByText('Cấp một lượt ghi âm')).toBeNull()
        return
      }
      const grantButton = await screen.findByText('Cấp một lượt ghi âm')
      expect(Boolean(screen.queryByText('Đánh dấu đã xử lý'))).toBe(officer)
      fireEvent.click(grantButton)
      expect(screen.getByText('Xác nhận')).toBeDisabled()
      fireEvent.change(screen.getByRole('textbox'), { target: { value: '  Lỗi micro rõ ràng  ' } })
      fireEvent.click(screen.getByText('Xác nhận'))
      expect(apiClient.post).toHaveBeenCalledWith('/official-exams/recovery/incident/decision', {
        action: 'GRANT_RECORDING',
        reason: 'Lỗi micro rõ ràng',
      })
      await screen.findByText(/Đã cấp lượt ghi âm/)
    },
  )
  it.each([
    ['HOLD', 'RECORDING_INTERRUPTED', false],
    ['RESUME_READY', 'RECORDING_REFUND', true],
    ['BLOCKED', 'RECORDING_INTERRUPTED', false],
    ['SYNC_ONLY', 'RECORDING_REFUND', true],
  ] as const)(
    'hides GRANT_RECORDING when resumeState=%s (kind=%s, officer=%s)',
    async (resumeState, kind, officer) => {
      vi.mocked(apiClient.get).mockResolvedValue({
        data: [{ ...row, resumeState, incidents: [{ ...incident, kind }] }],
      })
      show(officer)
      await screen.findByText(/Chờ xử lý/)
      expect(screen.queryByText('Cấp một lượt ghi âm')).toBeNull()
      expect(Boolean(screen.queryByText('Đánh dấu đã xử lý'))).toBe(officer)
    },
  )
  it('displays 422 quota error cleanly inside DecisionForm', async () => {
    vi.mocked(apiClient.get).mockResolvedValue({
      data: [
        {
          ...row,
          resumeState: 'ACTIVE',
          incidents: [{ ...incident, kind: 'RECORDING_INTERRUPTED' }],
        },
      ],
    })
    vi.mocked(apiClient.post).mockRejectedValue({
      status: 422,
      title: 'Không thể xử lý yêu cầu',
      detail:
        'RECORDING_GRANT_LIMIT_EXCEEDED: Vượt giới hạn cấp lại lượt ghi âm (tối đa 2 lượt/sinh viên/kỳ thi và 1 lượt/câu hỏi). Chuyển Khảo thí xử lý.',
    })
    show(true)
    fireEvent.click(await screen.findByText('Cấp một lượt ghi âm'))
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Xin cấp thêm' } })
    fireEvent.click(screen.getByText('Xác nhận'))
    await screen.findByText(
      'Vượt giới hạn cấp lại lượt ghi âm (tối đa 2 lượt/sinh viên/kỳ thi và 1 lượt/câu hỏi). Chuyển Khảo thí xử lý.',
    )
    expect(screen.queryByText(/RECORDING_GRANT_LIMIT_EXCEEDED/)).toBeNull()
  })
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
    expect(screen.getByText('Ghi chú (không bắt buộc)')).toBeInTheDocument()
    expect(screen.getByText('Xác nhận')).toBeEnabled()
    fireEvent.click(screen.getByText('Xác nhận'))
    expect(apiClient.post).toHaveBeenCalledWith('/official-exams/recovery/incident/decision', {
      action,
      reason: '',
    })
    await screen.findByText(label)
  })
  it.each(['SYNC_ONLY', 'SEALED_SYNC'])(
    'allows %s without offering resumption, and accepts legacy null state',
    async (resumeState) => {
      vi.mocked(apiClient.get).mockResolvedValue({
        data: [
          { ...row, resumeState, incidents: [] },
          { ...row, ticketId: 'old', resumeState: null, incidents: [] },
        ],
      })
      const onBlock = show(false, true)
      await screen.findByText('Chỉ đồng bộ bài đã khóa')
      expect(screen.queryByText('Chuyển Khảo thí')).toBeNull()
      expect(onBlock).toHaveBeenLastCalledWith(expect.objectContaining({ receivedCount: 0 }))
    },
  )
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
      forwarded: new Map(),
      pending: new Set(),
      attention: new Set(),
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
  it('unblocks shift closure after DENY_RESUME even with pendingCount > 0 while keeping blocked device lock and delivery status', async () => {
    vi.mocked(apiClient.get).mockResolvedValue({
      data: [
        {
          ...row,
          status: 'LOCKED',
          resumeState: 'BLOCKED',
          pendingCount: 2,
          incidents: [{ ...incident, status: 'DENIED' }],
        },
      ],
    })
    const onBlock = show(true)
    await screen.findByText('Đã từ chối vào lại')
    expect(onBlock).toHaveBeenLastCalledWith({
      forwarded: new Map(),
      pending: new Set(['ticket']),
      attention: new Set(),
      shiftId: 'shift',
      reason: '',
      blockedDevices: new Set(['ticket']),
      receivedCount: 0,
      delivery: new Map([['ticket', 'Đã từ chối vào lại']]),
    })
  })
  it('allows officer to DENY_RESUME on an APPROVED incident when resumeState is RESUME_READY', async () => {
    vi.mocked(apiClient.get)
      .mockResolvedValueOnce({
        data: [
          {
            ...row,
            resumeState: 'RESUME_READY',
            incidents: [{ ...incident, status: 'APPROVED' }],
          },
        ],
      })
      .mockResolvedValue({
        data: [
          {
            ...row,
            status: 'LOCKED',
            resumeState: 'BLOCKED',
            incidents: [{ ...incident, status: 'DENIED' }],
          },
        ],
      })
    vi.mocked(apiClient.post).mockResolvedValue({ data: undefined })
    show(true)
    const denyButton = await screen.findByText('Từ chối và giữ khóa')
    expect(screen.queryByText('Cho thi tiếp')).toBeNull()
    fireEvent.click(denyButton)
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Hết thời gian vào lại' } })
    fireEvent.click(screen.getByText('Xác nhận'))
    expect(apiClient.post).toHaveBeenCalledWith('/official-exams/recovery/incident/decision', {
      action: 'DENY_RESUME',
      reason: 'Hết thời gian vào lại',
    })
    await screen.findByText('Đã từ chối vào lại')
  })
  it('does not include stale ACTIVE tickets in blockedDevices so device unlock stays enabled', async () => {
    vi.mocked(apiClient.get).mockResolvedValue({
      data: [
        {
          ...row,
          resumeState: 'ACTIVE',
          lastSyncAt: '2020-01-01T00:00:00Z',
          incidents: [],
        },
      ],
    })
    const onBlock = show(true)
    await screen.findByText('Mất cập nhật')
    expect(onBlock).toHaveBeenLastCalledWith({
      forwarded: new Map(),
      pending: new Set(),
      attention: new Set(['ticket']),
      shiftId: 'shift',
      reason: expect.stringContaining('Chưa thể kết thúc ca'),
      blockedDevices: new Set(),
      receivedCount: 0,
      delivery: new Map([['ticket', 'Mất cập nhật']]),
    })
  })
  it('disables all DecisionForm action buttons when shift is not live', async () => {
    vi.mocked(apiClient.get).mockResolvedValue({
      data: [
        {
          ...row,
          resumeState: 'ACTIVE',
          incidents: [
            { ...incident, id: 'i-open', kind: 'SESSION_INTERRUPTED', status: 'OPEN' },
            { ...incident, id: 'i-rec', kind: 'RECORDING_INTERRUPTED', status: 'OPEN' },
            { ...incident, id: 'i-fwd', kind: 'SESSION_INTERRUPTED', status: 'FORWARDED' },
            { ...incident, id: 'i-sync', kind: 'SYNC_TIMEOUT', status: 'OPEN' },
          ],
        },
      ],
    })
    show(true, false, false)
    await screen.findByText('Cấp một lượt ghi âm')
    for (const label of [
      'Cấp một lượt ghi âm',
      'Cho thi tiếp',
      'Từ chối và giữ khóa',
      'Cho phép gửi trễ',
    ]) {
      expect(screen.getByText(label)).toBeDisabled()
    }
    for (const resolveBtn of screen.getAllByText('Đánh dấu đã xử lý')) {
      expect(resolveBtn).toBeDisabled()
    }

    cleanup()
    vi.mocked(apiClient.get).mockResolvedValue({
      data: [
        {
          ...row,
          resumeState: 'ACTIVE',
          incidents: [{ ...incident, id: 'i-open', kind: 'SESSION_INTERRUPTED', status: 'OPEN' }],
        },
      ],
    })
    show(false, true, false)
    expect(await screen.findByText('Chuyển Khảo thí')).toBeDisabled()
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
