import { act, fireEvent, render, renderHook, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { GroupReport } from '../GroupReport'
import { RoomReviews } from '../RoomReviews'
import { reportGroup, roomReviews, type RoomReview } from '@/services/incidentCenter.service'
import { useRoomReviews } from '../useRoomReviews'
import type { RecoveryTicket } from '@/services/examRecovery.service'
import type { ProctorSeatItem } from '@/types/proctor.types'
vi.mock('@/services/incidentCenter.service', () => ({ reportGroup: vi.fn(), roomReviews: vi.fn() }))

const seats = [1, 2, 3, 4, 5, 6].map(
  (n) =>
    ({
      ticketId: String(n),
      seatNumber: n,
      isCheckedIn: true,
      examStartedAt: n === 4 ? null : '09:30',
      fullName: 'SV ' + n,
      isSuspended: n === 3,
      isLocked: n === 5,
    }) as ProctorSeatItem,
)
const tickets = new Map(
  seats.map((seat, i) => [
    String(i + 1),
    {
      ticketId: seat.ticketId,
      status: 'IN_PROGRESS',
      resumeState: i === 0 ? 'ACTIVE' : 'HOLD',
      incidents:
        i === 0 ? [] : [{ kind: 'SESSION_INTERRUPTED', status: i === 5 ? 'FORWARDED' : 'OPEN' }],
    } as RecoveryTicket,
  ]),
)
describe('Room reporting', () => {
  it('refreshes after reconnect and polling, ignoring late results from the previous room', async () => {
    vi.useFakeTimers()
    try {
      let resolveOld!: (data: RoomReview[]) => void
      const old = new Promise<RoomReview[]>((resolve) => {
        resolveOld = resolve
      })
      const item: RoomReview = {
        id: 'r',
        ticketId: '2',
        kind: 'DISCIPLINE',
        status: 'FORWARDED',
        seenAt: null,
        queuedAt: '2026-12-21T09:00:00Z',
        decisionReason: null,
      }
      vi.mocked(roomReviews)
        .mockReturnValueOnce(old)
        .mockRejectedValueOnce(new Error('offline'))
        .mockResolvedValueOnce([item])
        .mockResolvedValueOnce([{ ...item, seenAt: '2026-12-21T09:00:30Z' }])
      const { result, rerender, unmount } = renderHook((room) => useRoomReviews(room, true, 0), {
        initialProps: 'A',
      })
      await act(async () => {
        rerender('B')
      })
      expect(result.current?.stale).toBe(true)
      await act(async () => {
        window.dispatchEvent(new Event('online'))
      })
      expect(result.current).toMatchObject({ shiftId: 'B', stale: false, data: [item] })
      await act(async () => {
        resolveOld([])
        await vi.advanceTimersByTimeAsync(15000)
      })
      expect(result.current?.data[0].seenAt).toBe('2026-12-21T09:00:30Z')
      unmount()
      await vi.advanceTimersByTimeAsync(15000)
      expect(roomReviews).toHaveBeenCalledTimes(4)
    } finally {
      vi.useRealTimers()
    }
  })
  it('submits only eligible selected seats with a reason and handles partial success by ticket', async () => {
    vi.mocked(reportGroup).mockResolvedValue([
      { id: '2', ok: false, error: 'INCIDENT_NOT_OPEN' },
      { id: '1', ok: true, error: null },
    ])
    const onSent = vi.fn()
    render(
      <GroupReport room="Lab" shiftId="room" seats={seats} tickets={tickets} onSent={onSent} />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Báo cáo sự cố chung' }))
    expect(screen.getAllByRole('checkbox')).toHaveLength(2)
    fireEvent.click(screen.getByText('Chọn tất cả'))
    const send = screen.getByRole('button', { name: 'Chuyển Khảo thí (2)' })
    expect(send).toBeDisabled()
    fireEvent.change(screen.getByRole('textbox'), { target: { value: ' Mất mạng ' } })
    fireEvent.click(send)
    await screen.findByText('Đã chuyển 1/2 yêu cầu')
    expect(reportGroup).toHaveBeenCalledWith('room', ['1', '2'], 'Mất mạng')
    expect(screen.getByText('Đã chuyển Khảo thí').closest('li')).toHaveTextContent('SV 1')
    expect(screen.getByText('Phiên đã thay đổi').closest('li')).toHaveTextContent('SV 2')
    expect(onSent).toHaveBeenCalledOnce()
  })
  it('guides proctor to use individual seat recovery when fewer than 2 seats are eligible or selected', () => {
    const { rerender } = render(
      <GroupReport
        room="Lab"
        shiftId="room"
        seats={seats.slice(0, 1)}
        tickets={tickets}
        onSent={vi.fn()}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Báo cáo sự cố chung' }))
    expect(
      screen.getByText(
        /Báo cáo sự cố chung yêu cầu ít nhất 2 sinh viên đủ điều kiện.*báo cáo riêng tại từng ghế/i,
      ),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Chuyển Khảo thí (0)' })).toBeDisabled()

    rerender(
      <GroupReport room="Lab" shiftId="room" seats={seats} tickets={tickets} onSent={vi.fn()} />,
    )
    const boxes = screen.getAllByRole('checkbox')
    fireEvent.click(boxes[0])
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Mất điện cục bộ' } })
    expect(
      screen.getByText(/Báo cáo sự cố chung cần chọn ít nhất 2 sinh viên.*báo cáo riêng tại từng ghế/i),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Chuyển Khảo thí (1)' })).toBeDisabled()

    fireEvent.click(boxes[1])
    expect(
      screen.queryByText(/Báo cáo sự cố chung cần chọn ít nhất 2 sinh viên/i),
    ).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Chuyển Khảo thí (2)' })).toBeEnabled()
  })
  it.each([
    ['FORWARDED', null, 'Đã chuyển Khảo thí'],
    ['FORWARDED', '2026-12-01', 'Khảo thí đã xem'],
    ['APPROVED', null, 'Đã cho thi tiếp'],
    ['DENIED', null, 'Đã từ chối'],
    ['DISMISSED', null, 'Không đình chỉ'],
    ['GRANTED', null, 'Đã đình chỉ'],
  ] as const)('shows %s seen %s', (status, seenAt, label) => {
    render(
      <RoomReviews
        items={[
          {
            id: '1',
            ticketId: '1',
            kind: ['DISMISSED', 'GRANTED'].includes(status) ? 'DISCIPLINE' : 'SESSION_INTERRUPTED',
            status,
            seenAt,
            queuedAt: '2026-12-01',
            decisionReason: null,
          } as RoomReview,
        ]}
      />,
    )
    expect(screen.getByText(label)).toBeInTheDocument()
  })
})
