import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ProctorShiftsPage } from '../ProctorShiftsPage'
import { officialExamService } from '@/services/officialExam.service'
import { useAuth } from '@/hooks/useAuth'

vi.mock('@/services/officialExam.service', () => ({
  officialExamService: {
    getShifts: vi.fn(),
  },
}))

vi.mock('@/hooks/useAuth', () => ({
  useAuth: vi.fn(),
}))

const mockGetShifts = vi.mocked(officialExamService.getShifts)
const mockUseAuth = vi.mocked(useAuth)

const sampleShifts = [
  {
    id: 'shift-active',
    sessionId: 'sess-1',
    shiftName: 'Ca 1 · PRN231 FE',
    roomLab: 'Phòng 201',
    startTime: '2026-12-10T07:00:00.000Z',
    endTime: '2026-12-10T09:00:00.000Z',
    proctorUserId: 'proctor-1',
    examinerUserId: 'ex-1',
    proctorName: 'Giám thị 1',
    examinerName: 'Giám khảo 1',
    status: 'in_progress',
    assignedTicketsCount: 24,
  },
  {
    id: 'shift-scheduled',
    sessionId: 'sess-1',
    shiftName: 'Ca 2 · SWD392 FE',
    roomLab: 'Phòng 305',
    startTime: '2026-12-10T10:00:00.000Z',
    endTime: '2026-12-10T12:00:00.000Z',
    proctorUserId: 'proctor-1',
    examinerUserId: 'ex-1',
    proctorName: 'Giám thị 1',
    examinerName: 'Giám khảo 1',
    status: 'scheduled',
    assignedTicketsCount: 18,
  },
  {
    id: 'shift-done',
    sessionId: 'sess-2',
    shiftName: 'Ca 3 · SWT301 FE',
    roomLab: 'Phòng 102',
    startTime: '2026-12-09T07:00:00.000Z',
    endTime: '2026-12-09T09:00:00.000Z',
    proctorUserId: 'proctor-1',
    examinerUserId: 'ex-1',
    proctorName: 'Giám thị 1',
    examinerName: 'Giám khảo 1',
    status: 'completed',
    assignedTicketsCount: 20,
  },
]

describe('ProctorShiftsPage — Current shifts and history', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockUseAuth.mockReturnValue({
      user: {
        id: 'proctor-1',
        email: 'proctor1@fpt.edu.vn',
        fullName: 'Giám thị 1',
        role: 'proctor',
      },
      isAuthenticated: true,
    } as never)
  })

  it('shows only current shifts with their status tabs and exact CTA links', async () => {
    mockGetShifts.mockResolvedValue(sampleShifts)

    render(
      <MemoryRouter>
        <ProctorShiftsPage />
      </MemoryRouter>,
    )

    expect(screen.getByRole('heading', { name: 'Lịch phân công' })).toBeInTheDocument()
    expect(await screen.findByText('Ca 1 · PRN231 FE')).toBeInTheDocument()
    expect(mockGetShifts).toHaveBeenCalledWith({ proctorUserId: 'proctor-1' })

    const activeShiftLink = screen.getByRole('link', { name: 'Vào phòng thi: Ca 1 · PRN231 FE' })
    expect(activeShiftLink).toHaveAttribute('href', '/proctor/attendance?shiftId=shift-active')
    expect(screen.getByRole('link', { name: 'Vào điểm danh: Ca 2 · SWD392 FE' })).toHaveAttribute(
      'href',
      '/proctor/attendance?shiftId=shift-scheduled',
    )
    expect(screen.queryByText('Ca 3 · SWT301 FE')).not.toBeInTheDocument()
    expect(screen.queryByRole('tab', { name: /Đã kết thúc/i })).not.toBeInTheDocument()
    expect(screen.getByRole('tab', { name: /Tất cả/i })).toHaveTextContent('2')

    // Filter by status tab
    fireEvent.click(screen.getByRole('tab', { name: /Sắp tới/i }))
    expect(screen.getByText('Ca 2 · SWD392 FE')).toBeInTheDocument()
    expect(screen.queryByText('Ca 1 · PRN231 FE')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('tab', { name: /Tất cả/i }))
    expect(screen.getByText('Ca 1 · PRN231 FE')).toBeInTheDocument()
  })

  it('shows retry alert when loading shifts fails and recovers on clicking Thử lại', async () => {
    mockGetShifts
      .mockRejectedValueOnce(new Error('Network error'))
      .mockResolvedValueOnce([sampleShifts[0]])

    render(
      <MemoryRouter>
        <ProctorShiftsPage />
      </MemoryRouter>,
    )

    expect(await screen.findByRole('alert')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Thử lại/i }))

    expect(await screen.findByText('Ca 1 · PRN231 FE')).toBeInTheDocument()
    expect(mockGetShifts).toHaveBeenCalledTimes(2)
  })

  it('shows completed, published and cancelled shifts only in history, with working tabs', async () => {
    mockGetShifts.mockResolvedValue([
      ...sampleShifts,
      { ...sampleShifts[2], id: 'shift-published', shiftName: 'Ca 4 · PRN231 RE', status: 'published' },
      { ...sampleShifts[2], id: 'shift-cancelled', shiftName: 'Ca 5 · SWD392 RE', status: 'cancelled' },
    ])

    render(
      <MemoryRouter initialEntries={['/proctor/history']}>
        <ProctorShiftsPage />
      </MemoryRouter>,
    )

    expect(await screen.findByRole('heading', { name: 'Lịch sử coi thi' })).toBeInTheDocument()
    expect(await screen.findByText('Ca 3 · SWT301 FE')).toBeInTheDocument()
    expect(screen.getByText('Ca 4 · PRN231 RE')).toBeInTheDocument()
    expect(screen.getByText('Ca 5 · SWD392 RE')).toBeInTheDocument()
    expect(screen.queryByText('Ca 1 · PRN231 FE')).not.toBeInTheDocument()
    expect(screen.queryByRole('tab', { name: /Đang diễn ra/i })).not.toBeInTheDocument()
    expect(screen.getByRole('tab', { name: /Tất cả/i })).toHaveTextContent('3')
    expect(screen.getByRole('link', { name: 'Xem lại: Ca 3 · SWT301 FE' })).toHaveAttribute(
      'href', '/proctor/attendance?shiftId=shift-done',
    )

    fireEvent.click(screen.getByRole('tab', { name: /Đã kết thúc/i }))
    expect(screen.queryByText('Ca 5 · SWD392 RE')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('tab', { name: /Đã hủy/i }))
    expect(screen.getByText('Ca 5 · SWD392 RE')).toBeInTheDocument()
    expect(screen.queryByText('Ca 3 · SWT301 FE')).not.toBeInTheDocument()
  })

  it('orders active shifts before scheduled shifts and shows a page-specific empty state', async () => {
    mockGetShifts.mockResolvedValueOnce([sampleShifts[2], sampleShifts[1], sampleShifts[0]])

    const firstRender = render(
      <MemoryRouter>
        <ProctorShiftsPage />
      </MemoryRouter>,
    )

    await screen.findByText('Ca 1 · PRN231 FE')
    const headings = screen.getAllByRole('heading', { level: 3 }).map((el) => el.textContent)
    expect(headings).toEqual(['Ca 1 · PRN231 FE', 'Ca 2 · SWD392 FE'])
    firstRender.unmount()

    mockGetShifts.mockResolvedValueOnce([])
    render(
      <MemoryRouter>
        <ProctorShiftsPage />
      </MemoryRouter>,
    )
    expect(await screen.findByText('Chưa có ca coi thi hiện tại')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Xem lịch sử coi thi/i })).toHaveAttribute(
      'href', '/proctor/history',
    )
  })
})
