import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { CalendarDays, ClipboardCheck, UserRound } from 'lucide-react'
import { StatusTabs } from '@/components/common/StatusTabs'
import { ExaminationOfficerDashboardPage } from '@/pages/examination-officer/ExaminationOfficerDashboardPage'
import { officialExamService } from '@/services/officialExam.service'
import { appealsService } from '@/services/appeals.service'
import { deadLetterQueueService } from '@/services/deadLetterQueue.service'
import { useAuth } from '@/hooks/useAuth'
import {
  CommandPaletteTrigger,
  PortalCommandPalette,
  type CommandPaletteItem,
} from '../PortalCommandPalette'
import {
  AnimatedNumber,
  RoleAvatar,
  SessionFiveStepProgress,
} from '../PortalVipPrimitives'

vi.mock('@/hooks/useAuth', () => ({
  useAuth: vi.fn(() => ({
    user: { id: 'eo-1', fullName: 'Cán bộ Khảo thí', email: 'eo@fpt.edu.vn', role: 'ExaminationOfficer' },
    hasRole: () => true,
  })),
}))

vi.mock('@/services/officialExam.service', () => ({
  officialExamService: {
    getSessions: vi.fn(async () => []),
    getShifts: vi.fn(async () => []),
  },
}))

vi.mock('@/services/appeals.service', () => ({
  appealsService: {
    list: vi.fn(async () => []),
  },
}))

vi.mock('@/services/deadLetterQueue.service', () => ({
  deadLetterQueueService: {
    listForExaminationOfficer: vi.fn(async () => []),
  },
}))

const SAMPLE_ITEMS: CommandPaletteItem[] = [
  {
    id: 'exams',
    label: 'Kỳ thi chính thức',
    description: 'Quản lý đợt thi và ca thi',
    group: 'Tổ chức & Coi thi',
    to: '/examination-officer/exams',
    icon: CalendarDays,
    keywords: ['ky thi', 'dot thi', 'xep ca'],
  },
  {
    id: 'appeals',
    label: 'Quản lý phúc khảo',
    description: 'Phân công giảng viên chấm lại và duyệt',
    group: 'Hậu kỳ & Sự cố',
    to: '/examination-officer/appeals',
    icon: ClipboardCheck,
    keywords: ['phuc khao', 'cham lai'],
    badgeText: '3 chờ xử lý',
  },
  {
    id: 'profile',
    label: 'Hồ sơ & Đổi mật khẩu',
    description: 'Cập nhật mật khẩu cá nhân',
    group: 'Tài khoản',
    to: '/profile',
    icon: UserRound,
    keywords: ['ho so', 'doi mat khau'],
  },
]

function PaletteHarness() {
  const [open, setOpen] = useState(false)
  const location = useLocation()
  return (
    <div>
      <span data-testid="current-path">{location.pathname}</span>
      <CommandPaletteTrigger onClick={() => setOpen(true)} />
      <PortalCommandPalette
        open={open}
        onOpenChange={setOpen}
        portalTitle="Cổng Khảo thí"
        items={SAMPLE_ITEMS}
      />
    </div>
  )
}

describe('PortalCommandPalette & VIP Primitives', () => {
  it('opens with Ctrl+K, filters diacritic-free Vietnamese queries, navigates on Enter, and closes on Escape', () => {
    render(
      <MemoryRouter initialEntries={['/examination-officer/dashboard']}>
        <PaletteHarness />
      </MemoryRouter>,
    )

    expect(screen.queryByRole('dialog')).toBeNull()

    fireEvent.keyDown(window, { key: 'k', ctrlKey: true })
    expect(screen.getByRole('dialog', { name: /Điều hướng nhanh Cổng Khảo thí/i })).toBeInTheDocument()

    const input = screen.getByRole('textbox', { name: /Tìm nhanh trong Cổng Khảo thí/i })
    fireEvent.change(input, { target: { value: 'phuc khao' } })

    expect(screen.getByRole('option', { name: /Quản lý phúc khảo/i })).toBeInTheDocument()
    expect(screen.queryByRole('option', { name: /Kỳ thi chính thức/i })).toBeNull()

    fireEvent.keyDown(window, { key: 'Enter' })
    expect(screen.getByTestId('current-path')).toHaveTextContent('/examination-officer/appeals')
    expect(screen.queryByRole('dialog')).toBeNull()

    fireEvent.keyDown(window, { key: 'k', ctrlKey: true })
    const reopenedInput = screen.getByRole('textbox', { name: /Tìm nhanh trong Cổng Khảo thí/i })
    fireEvent.change(reopenedInput, { target: { value: 'doi mat khau' } })
    expect(screen.getByRole('option', { name: /Hồ sơ & Đổi mật khẩu/i })).toBeInTheDocument()

    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('renders SessionFiveStepProgress accurately for partial and completed states', () => {
    const { rerender } = render(
      <SessionFiveStepProgress
        hasCandidates
        hasShifts
        isPrepHandedOver={false}
        hasAllocatedTickets={false}
        isGradesPublished={false}
      />,
    )
    expect(screen.getByText('2/5 bước')).toBeInTheDocument()

    rerender(
      <SessionFiveStepProgress
        hasCandidates
        hasShifts
        isPrepHandedOver
        hasAllocatedTickets
        isGradesPublished
      />,
    )
    expect(screen.getByText('✓ Hoàn tất 5/5')).toBeInTheDocument()
  })

  it('renders RoleAvatar with Vietnamese initials and distinct role styling', () => {
    const { container } = render(
      <div>
        <RoleAvatar fullName="Nguyễn Quang Thành" role="Admin" />
        <RoleAvatar fullName="Trần Minh Anh" role="Student" />
      </div>,
    )
    const avatars = container.querySelectorAll('span[aria-hidden="true"]')
    expect(avatars).toHaveLength(2)
    expect(avatars[0]).toHaveTextContent('QT')
    expect(avatars[1]).toHaveTextContent('MA')
    expect(avatars[0].className).not.toBe(avatars[1].className)
  })

  it('renders AnimatedNumber synchronously with final value in test mode', () => {
    render(<AnimatedNumber value={42} />)
    expect(screen.getByText('42')).toBeInTheDocument()
  })

  it('supports keyboard navigation and tab switching in StatusTabs variant="pills" with gliding layers', () => {
    function TabsHarness() {
      const [tab, setTab] = useState<'live' | 'scheduled' | 'done' | 'all'>('live')
      return (
        <StatusTabs
          variant="pills"
          label="Lọc trạng thái ca thi"
          value={tab}
          onChange={setTab}
          options={[
            { value: 'live', label: 'Đang diễn ra', count: 1 },
            { value: 'scheduled', label: 'Đã lên lịch', count: 3 },
            { value: 'done', label: 'Đã kết thúc', count: 4 },
            { value: 'all', label: 'Tất cả', count: 8 },
          ]}
        />
      )
    }

    render(<TabsHarness />)
    const liveTab = screen.getByRole('tab', { name: /Đang diễn ra/i })
    expect(liveTab).toHaveAttribute('aria-selected', 'true')

    fireEvent.keyDown(liveTab, { key: 'ArrowRight' })
    expect(screen.getByRole('tab', { name: /Đã lên lịch/i })).toHaveAttribute('aria-selected', 'true')

    fireEvent.keyDown(screen.getByRole('tab', { name: /Đã lên lịch/i }), { key: 'End' })
    expect(screen.getByRole('tab', { name: /Tất cả/i })).toHaveAttribute('aria-selected', 'true')

    fireEvent.keyDown(screen.getByRole('tab', { name: /Tất cả/i }), { key: 'Home' })
    expect(screen.getByRole('tab', { name: /Đang diễn ra/i })).toHaveAttribute('aria-selected', 'true')
  })

  it('shows 3 shifts by default on ExaminationOfficerDashboardPage and toggles Xem thêm / Thu gọn lại', async () => {
    vi.mocked(useAuth).mockReturnValue({
      user: {
        id: 'eo-1',
        fullName: 'Cán bộ Khảo thí',
        email: 'eo@fpt.edu.vn',
        role: 'ExaminationOfficer',
      },
      hasRole: () => true,
    } as never)

    const baseFutureMs = Date.now() + 2 * 24 * 60 * 60 * 1000
    vi.mocked(officialExamService.getSessions).mockResolvedValue([
      {
        id: 'sess-1',
        title: 'PRN231 · FA26',
        status: 'scheduled',
        examDate: new Date(baseFutureMs).toISOString().slice(0, 10),
        examAttemptType: 'FE',
      } as never,
    ])
    vi.mocked(officialExamService.getShifts).mockResolvedValue(
      Array.from({ length: 6 }, (_, i) => {
        const startMs = baseFutureMs + i * 24 * 60 * 60 * 1000
        return {
          id: `shift-${i + 1}`,
          sessionId: 'sess-1',
          shiftName: `Ca ưu tiên ${i + 1}`,
          roomLab: `20${i + 1}`,
          startTime: new Date(startMs).toISOString(),
          endTime: new Date(startMs + 90 * 60 * 1000).toISOString(),
          status: i === 0 ? 'in_progress' : 'scheduled',
          assignedTicketsCount: i + 2,
          maxSeats: 24,
          isGradesPublished: false,
        }
      }) as never,
    )
    vi.mocked(appealsService.list).mockResolvedValue(
      Array.from({ length: 5 }, (_, i) => ({
        id: `appeal-${i + 1}`,
        studentCode: `SE18000${i + 1}`,
        studentName: `Sinh viên ${i + 1}`,
        reason: `Đề nghị chấm lại ${i + 1}`,
        status: 'ASSIGNED_TO_LECTURER',
        assignedTo: 'lecturer-1',
      })) as never,
    )
    vi.mocked(deadLetterQueueService.listForExaminationOfficer).mockResolvedValue([])

    render(
      <MemoryRouter initialEntries={['/examination-officer/dashboard']}>
        <ExaminationOfficerDashboardPage />
      </MemoryRouter>,
    )

    const shiftsTable = screen.getByRole('table')
    expect(await within(shiftsTable).findByText('Ca ưu tiên 1')).toBeInTheDocument()
    expect(within(shiftsTable).getByText('Ca ưu tiên 2')).toBeInTheDocument()
    expect(within(shiftsTable).getByText('Ca ưu tiên 3')).toBeInTheDocument()
    expect(within(shiftsTable).queryByText('Ca ưu tiên 4')).toBeNull()

    const expandButton = screen.getByRole('button', { name: /Xem thêm 3 ca thi/i })
    expect(expandButton).toHaveAttribute('aria-expanded', 'false')

    fireEvent.click(expandButton)
    expect(screen.getByText('Ca ưu tiên 4')).toBeInTheDocument()
    expect(screen.getByText('Ca ưu tiên 6')).toBeInTheDocument()

    const collapseButton = screen.getByRole('button', { name: /Thu gọn lại/i })
    expect(collapseButton).toHaveAttribute('aria-expanded', 'true')

    fireEvent.click(collapseButton)
    expect(screen.queryByText('Ca ưu tiên 4')).toBeNull()

    expect(screen.getByText('SE180001')).toBeInTheDocument()
    expect(screen.getByText('SE180003')).toBeInTheDocument()
    expect(screen.queryByText('SE180004')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: /Xem thêm 2 đơn/i }))
    expect(screen.getByText('SE180004')).toBeInTheDocument()
    expect(screen.getByText('SE180005')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /^Thu gọn$/i }))
    expect(screen.queryByText('SE180004')).toBeNull()
  })
})
