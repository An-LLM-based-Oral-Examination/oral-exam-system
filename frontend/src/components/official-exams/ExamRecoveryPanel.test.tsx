import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import apiClient from '@/services/api.client'
import { MemoryRouter } from 'react-router-dom'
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
  it.each([
    ['ROOM_INFRASTRUCTURE', 'Sự cố hạ tầng phòng thi'],
    ['SYSTEM', 'Lỗi hệ thống'],
    ['PERSONAL', 'Thoát ứng dụng đã xác nhận'],
  ])('shows the frozen clock policy for %s without guessing missing time', async (cause, label) => {
    vi.mocked(apiClient.get).mockResolvedValue({
      data: [
        { ...row, resumeState: 'HOLD', incidents: [{ ...incident, status: 'FORWARDED', cause }] },
      ],
    })
    show(true)
    expect(await screen.findByText(label)).toBeVisible()
    expect(screen.getByText(/tối đa đến giờ kết thúc ca/)).toBeVisible()
    expect(screen.queryByText(/Còn lại khi gián đoạn|5 phút cộng dồn|Không bù giờ/)).toBeNull()
  })
  it.each(['FORWARDED', 'APPROVED'])('links to the formal proposal instead of deciding %s', async (status) => {
    vi.mocked(apiClient.get).mockResolvedValue({
      data: [{
        ...row,
        resumeState: status === 'APPROVED' ? 'RESUME_READY' : 'HOLD',
        incidents: [{ ...incident, status, pendingDisciplineId: 'request-id' }],
      }],
    })
    render(
      <MemoryRouter>
        <ExamRecoveryPanel
          shiftId="shift"
          seats={[]}
          officer live issueMode
          focusIncident={incident.id}
          focusTicket={row.ticketId}
          onCloseIssue={() => {}}
        />
      </MemoryRouter>,
    )
    const link = await screen.findByRole('link', { name: 'Xem đề nghị đình chỉ' })
    expect(link).toHaveAttribute('href', '/examination-officer/monitor?tab=incidents&incident=request-id')
    expect(screen.queryByText('Chờ xem xét đình chỉ')).toBeNull()
    expect(screen.queryByText('Cho thi tiếp')).toBeNull()
    expect(screen.queryByText('Từ chối và giữ khóa')).toBeNull()
    expect(screen.queryByText('Thu hồi quyền thi tiếp')).toBeNull()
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
    show(true, true)
    const list = await screen.findByRole('group', { name: 'Danh sách ghế' })
    expect(within(list).getAllByRole('button')).toHaveLength(24)
    const selectSeat = (number: number) =>
      fireEvent.click(within(list).getByRole('button', { name: new RegExp(`^Ghế ${number} ·`) }))
    selectSeat(5)
    expect(screen.getByRole('article')).toHaveTextContent('Chờ Giám thị xác minh')
    expect(screen.queryByText('Cho thi tiếp')).toBeNull()
    selectSeat(12)
    expect(screen.getByText('Cho thi tiếp')).toBeInTheDocument()
    expect(screen.getByText('Từ chối và giữ khóa')).toBeInTheDocument()
    selectSeat(24)
    expect(screen.queryByText('Cho thi tiếp')).toBeNull()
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
  it.each(['OPEN', 'RECORDING_GRANTED'])(
    'ignores retired recordings with status %s without blocking the room',
    async (status) => {
      vi.mocked(apiClient.get).mockResolvedValue({
        data: [
          {
            ...row,
            resumeState: 'ACTIVE',
            incidents: ['RECORDING_INTERRUPTED', 'RECORDING_REFUND'].map((kind) => ({
              ...incident,
              kind,
              status,
            })),
          },
        ],
      })
      const onBlock = show(true)
      await waitFor(() =>
        expect(onBlock).toHaveBeenCalledWith(
          expect.objectContaining({ blockedDevices: new Set() }),
        ),
      )
      expect(screen.queryByText('Cấp một lượt ghi âm')).toBeNull()
      expect(screen.queryByText('Đánh dấu đã xử lý')).toBeNull()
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
                remainingAtInterruptionSeconds: 1505,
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
    await screen.findByText('Xác minh của Giám thị')
    expect(screen.getByText(/Còn lại khi gián đoạn · 25 phút 5 giây/)).toBeVisible()
    expect(screen.getByText(/tối đa đến giờ kết thúc ca/)).toBeVisible()
    expect(screen.queryByText(/5 phút cộng dồn|Không bù giờ/)).toBeNull()
    expect(screen.getByText(/^Thiết bị tắt/)).toBeInTheDocument()
    fireEvent.click(screen.getByText(label))
    expect(screen.getByText('Chưa xác định nguyên nhân')).toBeInTheDocument()
    if (action === 'DENY_RESUME') {
      expect(screen.getByText('Xác nhận')).toBeDisabled()
      fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Vi phạm' } })
    } else expect(screen.getByText('Ghi chú (không bắt buộc)')).toBeInTheDocument()
    expect(screen.getByText('Xác nhận')).toBeEnabled()
    fireEvent.click(screen.getByText('Xác nhận'))
    expect(apiClient.post).toHaveBeenCalledWith('/official-exams/recovery/incident/decision', {
      action,
      reason: action === 'DENY_RESUME' ? 'Vi phạm' : '',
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
    await screen.findByText('Đã khôi phục 3 phút 30 giây')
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
    expect(screen.queryByText('Đã nộp bài')).toBeNull()
    fireEvent.click(screen.getByLabelText('Tải lại tình trạng nhận bài'))
    await screen.findByText('Đã nộp bài')
    expect(onBlock).toHaveBeenLastCalledWith({
      forwarded: new Map(),
      pending: new Set(),
      attention: new Set(),
      shiftId: 'shift',
      reason: '',
      blockedDevices: new Set(),
      receivedCount: 1,
      delivery: new Map([['ticket', 'Đã nộp bài']]),
    })
  })
  it('shows a single rejection note and readable history for sealed submissions', async () => {
    const reason = 'Đã xác minh tại phòng thi.'
    const history = [
      { actorId: 'system', reason: '', action: 'POST_SHIFT_SEAL_VERIFIED', at: incident.detectedAt },
      { actorId: 'system', reason: '', action: 'NEW_EVENT_CODE', at: incident.reportedAt },
      { actorId: 'officer', action: 'REJECT', at: incident.reportedAt, reason },
    ]
    vi.mocked(apiClient.get).mockResolvedValue({
      data: [{ ...row, incidents: [{ ...incident, kind: 'SYNC_TIMEOUT', status: 'REJECTED', questionId: 'q', history }] }],
    })
    render(
      <ExamRecoveryPanel officer live issueMode focusTicket="ticket" focusIncident="incident"
        shiftId="shift" seats={[]} onCloseIssue={vi.fn()} />,
    )
    fireEvent.click(await screen.findByText('Lịch sử xử lý'))
    expect(screen.getByText('Đã xác minh bài được khóa trước hạn')).toBeVisible()
    expect(screen.getAllByText(reason)).toHaveLength(1)
    expect(screen.queryByText(/POST_SHIFT|NEW_EVENT_CODE|Liên quan đến câu hỏi|Máy chủ ghi nhận/)).toBeNull()
  })
  it.each([true, false])('limits late approval to officers (officer=%s)', async (officer) => {
    vi.mocked(apiClient.get).mockResolvedValue({
      data: [{ ...row, incidents: [{ ...incident, kind: 'SYNC_TIMEOUT', status: 'FORWARDED' }] }],
    })
    show(officer)
    await screen.findByText('Nhận bài và sự cố', { exact: false })
    if (officer) await screen.findByText(/Quá hạn gửi bài/)
    expect(Boolean(screen.queryByText('Cho phép gửi bản đã khóa'))).toBe(officer)
    expect(screen.queryByText('Cấp một lượt ghi âm')).toBeNull()
  })
  it('forwards only the verified incident, without exposing answer details', async () => {
    vi.mocked(apiClient.get).mockResolvedValue({
      data: [
        {
          ...row,
          incidents: [
            { ...incident, kind: 'UPLOAD_PENDING', id: 'upload', questionId: 'secret' },
            { ...incident, kind: 'NO_VALID_RECORDING', id: 'broken' },
          ],
        },
      ],
    })
    show(false)
    const check = (await screen.findByText('Bản ghi chưa hoàn tất')).closest('section')!
    expect(screen.getAllByText('Chuyển Khảo thí')).toHaveLength(2)
    expect(screen.queryByText(/Liên quan đến câu hỏi|secret|Cho phép gửi/)).toBeNull()
    fireEvent.click(within(check).getByText('Chuyển Khảo thí'))
    expect(within(check).getByText('Xác nhận')).toBeDisabled()
    fireEvent.change(within(check).getByRole('textbox'), {
      target: { value: ' Đã kiểm tra ghế 2 ' },
    })
    fireEvent.click(within(check).getByText('Xác nhận'))
    expect(apiClient.post).toHaveBeenCalledWith('/official-exams/recovery/broken/decision', {
      action: 'FORWARD',
      reason: 'Đã kiểm tra ghế 2',
    })
  })
  it.each([
    ['UPLOAD_PENDING', 'FORWARDED', 'Cho phép gửi bản đã khóa', 'ALLOW_LATE'],
    ['UPLOAD_PENDING', 'UPLOAD_REJECTED', 'Từ chối', 'REJECT'],
    ['NO_VALID_RECORDING', 'FORWARDED', 'Đánh dấu đã xử lý', 'RESOLVE'],
  ])('requires officer reason for %s in %s via %s', async (kind, status, label, action) => {
    vi.mocked(apiClient.get).mockResolvedValue({
      data: [{ ...row, incidents: [{ ...incident, kind, status, affectedCount: 2 }] }],
    })
    show(true)
    fireEvent.click(await screen.findByText(label))
    expect(screen.getByText(/Số bản bị ảnh hưởng · 2/)).toBeInTheDocument()
    expect(screen.getByText('Xác nhận')).toBeDisabled()
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Đã đối chiếu' } })
    fireEvent.click(screen.getByText('Xác nhận'))
    expect(apiClient.post).toHaveBeenCalledWith('/official-exams/recovery/incident/decision', {
      action,
      reason: 'Đã đối chiếu',
    })
  })
  it.each(['OPEN', 'LATE_ALLOWED', 'REJECTED'])(
    'prevents officer override while %s',
    async (status) => {
      vi.mocked(apiClient.get).mockResolvedValue({
        data: [
          {
            ...row,
            incidents: [
              { ...incident, kind: 'UPLOAD_PENDING', status },
              { ...incident, id: 'display', kind: 'SESSION_INTERRUPTED' },
            ],
          },
        ],
      })
      const block = show(true)
      await screen.findByText('Máy chủ chưa xác nhận bài')
      expect(screen.queryByText(/Cho phép gửi bản đã khóa|Đánh dấu đã xử lý|^Từ chối$/)).toBeNull()
      if (status === 'LATE_ALLOWED')
        expect(block).toHaveBeenCalledWith(
          expect.objectContaining({ blockedDevices: new Set(['ticket']) }),
        )
    },
  )
  it('blocks closing and device transfer without exposing unverified incidents to officers', async () => {
    vi.mocked(apiClient.get).mockResolvedValue({
      data: [{ ...row, incidents: [], hasUnverifiedIncidents: true }],
    })
    const block = show(true)
    await waitFor(() =>
      expect(block).toHaveBeenCalledWith(
        expect.objectContaining({
          blockedDevices: new Set(['ticket']),
          reason: expect.stringContaining('Chưa thể kết thúc'),
        }),
      ),
    )
    expect(screen.queryByText('Cho phép gửi bản đã khóa')).toBeNull()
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
  it.each([true, false])(
    'shows the shift ceiling and current risk in the focused dialog (%s)',
    async (risk) => {
      vi.mocked(apiClient.get).mockResolvedValue({
        data: [
          {
            ...row,
            resumeState: 'HOLD',
            hasUnresolvedRisk: risk,
            serverNow: '2026-12-20T10:48:00Z',
            shiftEndUtc: risk ? '2026-12-20T11:00:00Z' : '2026-12-20T11:30:00Z',
            incidents: [{ ...incident, status: 'FORWARDED', evidenceCode: 'UNKNOWN_SIGNAL_TOKEN', remainingAtInterruptionSeconds: 1500 }],
          },
        ],
      })
      render(
        <ExamRecoveryPanel
          officer
          live
          issueMode
          focusTicket="ticket"
          focusIncident="incident"
          shiftId="shift"
          seats={[]}
          onCloseIssue={vi.fn()}
        />,
      )
      const summary = await screen.findByText('Nhật ký hệ thống')
      const log = within(summary.closest('details')!)
      expect(log.getByText('25:00')).not.toBeVisible()
      if (risk) expect(log.getByText('12:00')).not.toBeVisible()
      expect(Boolean(screen.queryByText(/vi phạm nghiêm trọng/))).toBe(risk)
      expect(screen.getByText('Lịch sử xử lý').closest('details')).not.toHaveAttribute('open')
      fireEvent.click(summary)
      expect(log.getByText('25:00')).toBeVisible()
      expect(log.queryByText('UNKNOWN_SIGNAL_TOKEN')).toBeNull()
      if (risk) expect(log.getByText('12:00')).toBeVisible()
      else expect(log.queryByText('12:00')).toBeNull()
      fireEvent.click(summary)
      expect(log.getByText('25:00')).not.toBeVisible()
      fireEvent.click(screen.getByText('Cho thi tiếp'))
      expect(screen.getByText('Xác nhận')).toBeEnabled()
    },
  )
  it('keeps the proctor report and server receipt in one place when both panels are open', async () => {
    const report = 'Khi tôi đến ghế 04, máy đã trở về màn hình đăng nhập.'
    const decision = 'Đã đối chiếu với biên bản phòng thi.'
    const history = [
      { action: 'FORWARD', actorId: 'p', at: '2026-12-20T10:32:00Z', reason: report },
      { action: 'DENY_RESUME', actorId: 'eo', at: '2026-12-20T10:34:00Z', reason: decision },
    ]
    vi.mocked(apiClient.get).mockResolvedValue({
      data: [
        { ...row, resumeState: 'BLOCKED', incidents: [{ ...incident, status: 'DENIED', history }] },
      ],
    })
    render(
      <ExamRecoveryPanel
        officer
        live
        issueMode
        shiftId="shift"
        seats={[]}
        focusTicket="ticket"
        focusIncident="incident"
        onCloseIssue={vi.fn()}
      />,
    )
    const timeline = await screen.findByText('Lịch sử xử lý')
    const system = screen.getByText('Nhật ký hệ thống')
    fireEvent.click(timeline)
    fireEvent.click(system)
    expect(screen.getByText(report)).toBeVisible()
    const events = within(timeline.closest('details')!)
    expect(screen.getByText('Thời điểm gián đoạn').nextElementSibling).toHaveTextContent(/^\d{2}:\d{2}:\d{2}$/)
    expect(events.getByText(/^\d{2}:32:00$/)).toBeVisible()
    expect(within(system.closest('details')!).getByText(/Máy chủ ghi nhận/)).toHaveTextContent(/· \d{2}:31:00$/)
    expect(events.queryByText(/Khi tôi đến ghế 04/)).toBeNull()
    expect(events.getByText('Giám thị chuyển yêu cầu đến Khảo thí')).toBeVisible()
    expect(events.getByText(decision)).toBeVisible()
    expect(events.queryByText(/Máy chủ ghi nhận/)).toBeNull()
    expect(within(system.closest('details')!).getByText(/Máy chủ ghi nhận/)).toBeVisible()
  })
  it('removes the confirmation when the student resumes during review', async () => {
    vi.mocked(apiClient.get)
      .mockResolvedValueOnce({
        data: [
          { ...row, resumeState: 'RESUME_READY', incidents: [{ ...incident, status: 'APPROVED' }] },
        ],
      })
      .mockResolvedValue({
        data: [
          {
            ...row,
            resumeState: 'ACTIVE',
            incidents: [{ ...incident, status: 'RESUMED', compensationSeconds: 75 }],
          },
        ],
      })
    render(
      <ExamRecoveryPanel
        shiftId="shift"
        seats={[]}
        officer
        live
        issueMode
        focusTicket="ticket"
        onCloseIssue={vi.fn()}
      />,
    )
    fireEvent.click(await screen.findByText('Thao tác khác'))
    fireEvent.click(screen.getByText('Thu hồi quyền thi tiếp'))
    expect(screen.getByText('Xác nhận thu hồi')).toBeDisabled()
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Kiểm tra lại biên bản' } })
    expect(screen.getByText('Xác nhận thu hồi')).toBeEnabled()
    fireEvent.click(screen.getByText('Làm mới'))
    await screen.findByText('Đã vào lại')
    expect(screen.getByText(/Đã khôi phục 1 phút 15 giây/)).toBeInTheDocument()
    expect(screen.queryByText('Xác nhận thu hồi')).toBeNull()
    expect(screen.queryByText('Thao tác khác')).toBeNull()
    expect(apiClient.post).not.toHaveBeenCalled()
  })
  it.each([
    ['OPEN', 'Chờ Giám thị xác minh'],
    ['FORWARDED', 'Chờ Khảo thí duyệt'],
    ['DENIED', 'Từ chối, giữ khóa bài'],
  ])('shows only the appropriate actions for %s in the officer dialog', async (status, label) => {
    vi.mocked(apiClient.get).mockResolvedValue({
      data: [
        {
          ...row,
          resumeState: status === 'DENIED' ? 'BLOCKED' : 'HOLD',
          incidents: [{ ...incident, status }],
        },
      ],
    })
    render(
      <ExamRecoveryPanel
        shiftId="shift"
        seats={[]}
        officer
        live
        issueMode
        focusTicket="ticket"
        onCloseIssue={vi.fn()}
      />,
    )
    await screen.findByText(label)
    expect(!!screen.queryByText('Cho thi tiếp')).toBe(status === 'FORWARDED')
    expect(!!screen.queryByText('Từ chối và giữ khóa')).toBe(status === 'FORWARDED')
    expect(screen.queryByText('Thao tác khác')).toBeNull()
    expect(screen.queryByText('Lịch sử ghi âm')).toBeNull()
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
    render(
      <ExamRecoveryPanel
        shiftId="shift"
        seats={[]}
        officer
        live
        issueMode
        focusTicket="ticket"
        onCloseIssue={vi.fn()}
      />,
    )
    const menu = await screen.findByText('Thao tác khác')
    expect(screen.queryByText('Từ chối và giữ khóa')).toBeNull()
    expect(screen.queryByText('Cho thi tiếp')).toBeNull()
    expect(menu.closest('details')?.open).toBe(false)
    fireEvent.click(menu)
    fireEvent.click(screen.getByText('Thu hồi quyền thi tiếp'))
    expect(screen.getByRole('alert')).toHaveTextContent('Vé thi sẽ bị khóa')
    fireEvent.click(screen.getByText('Hủy'))
    expect(apiClient.post).not.toHaveBeenCalled()
    fireEvent.click(screen.getByText('Thao tác khác'))
    fireEvent.click(screen.getByText('Thu hồi quyền thi tiếp'))
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Hết thời gian vào lại' } })
    expect(apiClient.post).not.toHaveBeenCalled()
    fireEvent.click(screen.getByText('Xác nhận thu hồi'))
    expect(apiClient.post).toHaveBeenCalledWith('/official-exams/recovery/incident/decision', {
      action: 'DENY_RESUME',
      reason: 'Hết thời gian vào lại',
    })
    await screen.findByText('Từ chối, giữ khóa bài')
    expect(screen.queryByText('Thao tác khác')).toBeNull()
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
            { ...incident, id: 'i-sync', kind: 'SYNC_TIMEOUT', status: 'FORWARDED' },
          ],
        },
      ],
    })
    show(true, false, false)
    await screen.findByText('Cho thi tiếp')
    for (const label of ['Cho thi tiếp', 'Từ chối và giữ khóa', 'Cho phép gửi bản đã khóa']) {
      expect(screen.getByText(label)).toBeDisabled()
    }
    expect(screen.queryByText('Đánh dấu đã xử lý')).toBeNull()
    expect(screen.getByText('Từ chối')).toBeDisabled()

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
