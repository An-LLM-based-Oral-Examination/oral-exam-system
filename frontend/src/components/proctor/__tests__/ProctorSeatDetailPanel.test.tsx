import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ProctorSeatDetailPanel } from '../ProctorSeatDetailPanel'
import type { ProctorSeatItem } from '@/types/proctor.types'

function makeSeat(overrides: Partial<ProctorSeatItem> = {}): ProctorSeatItem {
  return {
    ticketId: 'ticket-1',
    seatNumber: 4,
    isOccupied: true,
    studentId: 'stu-1',
    studentCode: 'SE180104',
    fullName: 'Nguyễn Minh Quân',
    ipAddress: null,
    status: 'IN_PROGRESS',
    isCheckedIn: true,
    isSuspended: false,
    suspensionReason: null,
    checkedInAt: '2026-12-10T08:00:00Z',
    examStartedAt: null,
    submittedAt: null,
    deviceId: null,
    violationCount: 0,
    hasCheckInPhoto: true,
    checkInPhotoCapturedAtUtc: '2026-12-10T07:59:00Z',
    directCheckInVerificationStatus: 'NONE',
    directCheckInVerificationRequestedAtUtc: null,
    directCheckInVerificationConfirmedAtUtc: null,
    ...overrides,
  }
}

describe('ProctorSeatDetailPanel', () => {
  it('renders undo check-in before exam start and surfaces Đình chỉ thi (0đ) reason', () => {
    const onMarkAttendance = vi.fn()
    const { rerender } = render(
      <ProctorSeatDetailPanel
        seat={makeSeat()}
        inSheet={false}
        canRecordAttendance
        busy={false}
        violationCount={0}
        alerts={[]}
        onMarkAttendance={onMarkAttendance}
        onOpenViolation={vi.fn()}
        onOpenDirectVerification={vi.fn()}
        onOpenPhoto={vi.fn()}
      />,
    )

    const undoBtn = screen.getByRole('button', {
      name: /Hoàn tác điểm danh \(chuyển về chưa vào phòng\)/i,
    })
    fireEvent.click(undoBtn)
    expect(onMarkAttendance).toHaveBeenCalledWith(expect.objectContaining({ ticketId: 'ticket-1' }), false)

    rerender(
      <ProctorSeatDetailPanel
        seat={makeSeat({
          status: 'LOCKED',
          isSuspended: true,
          suspensionReason: 'Sử dụng tài liệu trái phép',
        })}
        inSheet={false}
        canRecordAttendance
        busy={false}
        violationCount={1}
        alerts={[]}
        onMarkAttendance={onMarkAttendance}
        onOpenViolation={vi.fn()}
        onOpenDirectVerification={vi.fn()}
        onOpenPhoto={vi.fn()}
      />,
    )

    expect(screen.getByText('Đình chỉ thi (0đ): Sử dụng tài liệu trái phép')).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: /Hoàn tác điểm danh/i }),
    ).not.toBeInTheDocument()
  })
})
