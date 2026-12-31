import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { isRouteAllowedForRole } from '@/routes/routeAccess'
import { attendanceRoles } from '@/lib/task09Permissions'
import {
  getShiftCloseBlockReason,
  isRecoveryTicketBlockingClose,
  type RecoveryTicket,
} from '@/services/examRecovery.service'
import { ChangePasswordPage } from '@/pages/auth/ChangePasswordPage'

const mocks = vi.hoisted(() => ({
  navigate: vi.fn(),
  changePassword: vi.fn(),
  logout: vi.fn(),
}))

vi.mock('react-router-dom', () => ({
  useNavigate: () => mocks.navigate,
}))

vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({
    user: {
      id: 'user-1',
      fullName: 'Nguyen Van A',
      email: 'anv@fpt.edu.vn',
      role: 'Student',
      loginMethod: 'password',
      mustChangePassword: false,
    },
    changePassword: mocks.changePassword,
    logout: mocks.logout,
  }),
}))

vi.mock('@/components/common/toastStore', () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}))

function buildTicket(overrides: Partial<RecoveryTicket> = {}): RecoveryTicket {
  return {
    ticketId: 'ticket-1',
    examDeadlineUtc: '2026-12-22T09:00:00Z',
    resumeState: 'ACTIVE',
    seatNumber: 1,
    studentId: 'student-1',
    status: 'IN_PROGRESS',
    pendingCount: 1,
    lastSyncAt: '2026-12-22T08:40:00Z',
    incidents: [],
    ...overrides,
  }
}

describe('TeamAudit all 9 fixes FE regressions', () => {
  it('Fix #1: allows Instructor role on /proctor routes and attendance actions', () => {
    expect(isRouteAllowedForRole('Instructor', '/proctor')).toBe(true)
    expect(isRouteAllowedForRole('Instructor', '/proctor/attendance')).toBe(true)
    expect(attendanceRoles).toContain('Instructor')
    expect(attendanceRoles).not.toContain('Student')
  })

  it('Fix #3: releases close block after shiftEnd + 120s grace for sync, HOLD and open incidents', () => {
    const shiftEnd = '2026-12-22T09:00:00Z'
    const endMs = Date.parse(shiftEnd)
    const staleRow = buildTicket()

    expect(isRecoveryTicketBlockingClose(staleRow, shiftEnd, endMs + 60_000)).toBe(true)
    expect(isRecoveryTicketBlockingClose(staleRow, shiftEnd, endMs + 120_000)).toBe(true)
    expect(isRecoveryTicketBlockingClose(staleRow, shiftEnd, endMs + 120_001)).toBe(false)
    expect(getShiftCloseBlockReason([staleRow], shiftEnd, endMs + 120_001)).toBe('')

    // A ticket deadline cannot extend the shift. Only use it if the shift end is unavailable.
    const compensatedRow = buildTicket({ examDeadlineUtc: '2026-12-22T09:05:00Z' })
    expect(isRecoveryTicketBlockingClose(compensatedRow, shiftEnd, endMs + 120_001)).toBe(false)
    expect(isRecoveryTicketBlockingClose(compensatedRow, null, endMs + 420_000)).toBe(true)
    expect(isRecoveryTicketBlockingClose(compensatedRow, null, endMs + 420_001)).toBe(false)

    const beforeFirstSync = buildTicket({
      lastSyncAt: null,
      pendingCount: 0,
      compensatedSeconds: 180,
      examDeadlineUtc: '2026-12-22T09:03:00Z',
    })
    expect(isRecoveryTicketBlockingClose(beforeFirstSync, shiftEnd, endMs)).toBe(true)
    expect(isRecoveryTicketBlockingClose(beforeFirstSync, shiftEnd, endMs + 120_000)).toBe(true)
    expect(isRecoveryTicketBlockingClose(beforeFirstSync, shiftEnd, endMs + 120_001)).toBe(false)
    expect(isRecoveryTicketBlockingClose({ ...beforeFirstSync, status: 'SUBMITTED' }, shiftEnd, endMs)).toBe(false)
    expect(isRecoveryTicketBlockingClose({ ...compensatedRow, compensatedSeconds: 0 }, shiftEnd, endMs + 120_001)).toBe(false)

    const holdRow = buildTicket({ resumeState: 'HOLD' })
    expect(isRecoveryTicketBlockingClose(holdRow, shiftEnd, endMs + 120_000)).toBe(true)
    expect(isRecoveryTicketBlockingClose(holdRow, shiftEnd, endMs + 120_001)).toBe(false)

    const openIncidentRow = buildTicket({
      incidents: [
        {
          id: 'inc-1',
          kind: 'SYNC_TIMEOUT',
          detectedAt: shiftEnd,
          reportedAt: shiftEnd,
          status: 'OPEN',
          history: [],
        },
      ],
    })
    expect(isRecoveryTicketBlockingClose(openIncidentRow, shiftEnd, endMs + 120_000)).toBe(true)
    expect(isRecoveryTicketBlockingClose(openIncidentRow, shiftEnd, endMs + 120_001)).toBe(false)
  })

  it('Fix #9c: rejects weak passwords missing any of the 5 criteria on ChangePasswordPage', () => {
    mocks.changePassword.mockClear()
    render(<ChangePasswordPage />)

    fireEvent.change(screen.getByLabelText('Mật khẩu hiện tại'), {
      target: { value: 'OldPass!123' },
    })
    fireEvent.change(screen.getByLabelText('Mật khẩu mới'), {
      target: { value: 'weakpassword123' },
    })
    fireEvent.change(screen.getByLabelText('Xác nhận mật khẩu mới'), {
      target: { value: 'weakpassword123' },
    })

    fireEvent.click(screen.getByRole('button', { name: 'Xác Nhận Đổi Mật Khẩu' }))

    expect(
      screen.getByText(
        'Mật khẩu mới phải kết hợp chữ in hoa, chữ thường, chữ số và ký tự đặc biệt.',
      ),
    ).toBeInTheDocument()
    expect(mocks.changePassword).not.toHaveBeenCalled()
  })
})
