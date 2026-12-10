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

describe('ProctorShiftsPage — Shift list, status tabs, search & lowercase role', () => {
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

  it('loads assigned shifts with lowercase proctor role, filters via pill tabs & search, and renders exact CTA links', async () => {
    mockGetShifts.mockResolvedValue(sampleShifts)

    render(
      <MemoryRouter>
        <ProctorShiftsPage />
      </MemoryRouter>,
    )

    expect(screen.getByRole('heading', { name: 'Ca coi thi của tôi' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Hồ sơ' })).toHaveAttribute('href', '/profile')
    expect(await screen.findByText('Ca 1 · PRN231 FE')).toBeInTheDocument()
    expect(mockGetShifts).toHaveBeenCalledWith({ proctorUserId: 'proctor-1' })

    const activeShiftLink = screen.getByRole('link', { name: 'Vào phòng thi: Ca 1 · PRN231 FE' })
    expect(activeShiftLink).toHaveAttribute('href', '/proctor/attendance?shiftId=shift-active')
    expect(activeShiftLink.className).toContain('after:inset-0')
    expect(screen.getByRole('link', { name: 'Vào điểm danh: Ca 2 · SWD392 FE' })).toHaveAttribute(
      'href',
      '/proctor/attendance?shiftId=shift-scheduled',
    )
    expect(screen.getByRole('link', { name: 'Xem lại: Ca 3 · SWT301 FE' })).toHaveAttribute(
      'href',
      '/proctor/attendance?shiftId=shift-done',
    )

    // Filter by status tab
    fireEvent.click(screen.getByRole('tab', { name: /Sắp tới/i }))
    expect(screen.getByText('Ca 2 · SWD392 FE')).toBeInTheDocument()
    expect(screen.queryByText('Ca 1 · PRN231 FE')).not.toBeInTheDocument()

    // Reset to all & search by room
    fireEvent.click(screen.getByRole('tab', { name: /Tất cả/i }))
    const searchInput = screen.getByLabelText('Tìm theo tên ca hoặc phòng thi')
    fireEvent.change(searchInput, { target: { value: 'Phòng 102' } })
    expect(screen.getByText('Ca 3 · SWT301 FE')).toBeInTheDocument()
    expect(screen.queryByText('Ca 1 · PRN231 FE')).not.toBeInTheDocument()

    // Empty search result offers reset button
    fireEvent.change(searchInput, { target: { value: 'KhongTonTai' } })
    expect(screen.getByText('Không có ca phù hợp bộ lọc')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Đặt lại bộ lọc' }))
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

  it('orders active shifts before scheduled and completed shifts and renders empty state when none assigned', async () => {
    mockGetShifts.mockResolvedValueOnce([sampleShifts[2], sampleShifts[1], sampleShifts[0]])

    const firstRender = render(
      <MemoryRouter>
        <ProctorShiftsPage />
      </MemoryRouter>,
    )

    await screen.findByText('Ca 1 · PRN231 FE')
    const headings = screen.getAllByRole('heading', { level: 2 }).map((el) => el.textContent)
    expect(headings).toEqual(['Ca 1 · PRN231 FE', 'Ca 2 · SWD392 FE', 'Ca 3 · SWT301 FE'])
    firstRender.unmount()

    mockGetShifts.mockResolvedValueOnce([])
    render(
      <MemoryRouter>
        <ProctorShiftsPage />
      </MemoryRouter>,
    )
    expect(await screen.findByText('Chưa có ca thi được phân công')).toBeInTheDocument()
  })
})
