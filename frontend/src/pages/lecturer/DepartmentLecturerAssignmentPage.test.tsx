import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import DepartmentLecturerAssignmentPage from './DepartmentLecturerAssignmentPage'

const mocks = vi.hoisted(() => ({
  role: 'DepartmentHead',
  offerings: vi.fn(),
  assignments: vi.fn(),
  search: vi.fn(),
  sync: vi.fn(),
  listSemesters: vi.fn(),
}))
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { role: mocks.role } }) }))
vi.mock('@/services/lecturerAssignment.service', () => ({ lecturerAssignmentService: mocks }))
vi.mock('@/services/class.service', () => ({
  classService: { listSemesters: mocks.listSemesters },
}))

const offering = {
  courseOfferingId: 'offering-fall',
  courseId: 'course',
  courseCode: 'PRN212',
  courseName: 'Programming',
  semesterId: 'fall',
  semesterCode: 'FA26',
  isOfferingEnabled: true,
}
const lecturer = {
  lecturerId: 'teacher-a',
  fullName: 'Nguyễn An',
  email: 'an@example.test',
  isActive: true,
  semesterId: 'fall',
  semesterCode: 'FA26',
  courseOfferingId: 'offering-fall',
}
const candidate = { id: 'teacher-b', fullName: 'Trần Bình', email: 'binh@example.test' }
const secondCandidate = { id: 'teacher-c', fullName: 'Lê Cường', email: 'cuong@example.test' }

beforeEach(() => {
  vi.clearAllMocks()
  mocks.role = 'DepartmentHead'
  mocks.offerings.mockResolvedValue([offering])
  mocks.assignments.mockResolvedValue([lecturer])
  mocks.search.mockResolvedValue([candidate])
  mocks.listSemesters.mockResolvedValue([])
  mocks.sync.mockResolvedValue({
    courseOfferingId: offering.courseOfferingId,
    lecturers: [
      lecturer,
      {
        ...lecturer,
        lecturerId: candidate.id,
        fullName: candidate.fullName,
        email: candidate.email,
      },
    ],
  })
})

describe('Department lecturer assignments', () => {
  it('does not load assignment data for other portal roles', () => {
    mocks.role = 'Admin'
    render(<DepartmentLecturerAssignmentPage />)
    expect(screen.getByRole('alert').textContent).toContain('Chỉ Trưởng bộ môn')
    expect(mocks.offerings).not.toHaveBeenCalled()
  })

  it('filters offerings by semester and loads actual assignments of the selected offering', async () => {
    mocks.offerings.mockResolvedValue([
      offering,
      {
        ...offering,
        courseOfferingId: 'offering-spring',
        semesterId: 'spring',
        semesterCode: 'SP27',
      },
    ])
    render(<DepartmentLecturerAssignmentPage />)
    await screen.findByRole('button', { name: 'Gỡ phân công Nguyễn An' })
    expect(mocks.assignments).toHaveBeenCalledWith('offering-fall', expect.any(AbortSignal))
    fireEvent.click(screen.getByRole('button', { name: 'Học kỳ' }))
    fireEvent.click(await screen.findByRole('option', { name: 'SP27' }))
    await waitFor(() =>
      expect(mocks.assignments).toHaveBeenCalledWith('offering-spring', expect.any(AbortSignal)),
    )
  })

  it('preloads available lecturers on open, filters 1-char client-side without extra API calls, searches at 2+ chars, and requires confirmation before adding', async () => {
    mocks.search.mockImplementation(async (_offeringId: string, query = '') => {
      if (!query) return [candidate, secondCandidate]
      return [candidate]
    })
    render(<DepartmentLecturerAssignmentPage />)
    await screen.findByRole('button', { name: 'Gỡ phân công Nguyễn An' })
    fireEvent.click(screen.getByRole('button', { name: 'Thêm phân công' }))

    expect(await screen.findByRole('option', { name: 'Trần Bình — binh@example.test' })).toBeTruthy()
    expect(screen.getByRole('option', { name: 'Lê Cường — cuong@example.test' })).toBeTruthy()
    expect(screen.getByText('Chọn từ danh sách bên dưới (2 giảng viên chưa phân công)')).toBeTruthy()
    expect(mocks.search).toHaveBeenCalledTimes(1)
    expect(mocks.search).toHaveBeenCalledWith(offering.courseOfferingId, '', expect.any(AbortSignal))

    fireEvent.change(screen.getByLabelText('Tìm giảng viên'), {
      target: { value: 'b' },
    })
    expect(screen.getByRole('option', { name: 'Trần Bình — binh@example.test' })).toBeTruthy()
    expect(screen.queryByRole('option', { name: 'Lê Cường — cuong@example.test' })).toBeNull()
    expect(mocks.search).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('button', { name: 'Xóa tìm kiếm' }))
    expect(screen.getByRole('option', { name: 'Lê Cường — cuong@example.test' })).toBeTruthy()
    expect(mocks.search).toHaveBeenCalledTimes(1)

    fireEvent.change(screen.getByLabelText('Tìm giảng viên'), {
      target: { value: 'binh' },
    })
    await waitFor(() =>
      expect(mocks.search).toHaveBeenCalledWith(
        offering.courseOfferingId,
        'binh',
        expect.any(AbortSignal),
      ),
    )
    fireEvent.click(await screen.findByRole('option', { name: 'Trần Bình — binh@example.test' }))
    fireEvent.click(screen.getByRole('button', { name: 'Thêm giảng viên' }))
    expect(screen.getByRole('alertdialog')).toBeTruthy()
    expect(screen.getByRole('alertdialog').textContent).toContain('Giảng viên sẽ được cấp quyền')
    expect(screen.getByRole('alertdialog').textContent).not.toContain('Gỡ phân công chỉ thu hồi quyền')
    expect(mocks.sync).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận' }))
    await waitFor(() =>
      expect(mocks.sync).toHaveBeenCalledWith(offering.courseOfferingId, [
        lecturer.lecturerId,
        candidate.id,
      ]),
    )
    await screen.findByRole('button', { name: 'Gỡ phân công Trần Bình' })
  })

  it('can cancel removal and only updates the list after the server confirms', async () => {
    mocks.sync.mockResolvedValue({
      courseOfferingId: offering.courseOfferingId,
      lecturers: [{ ...lecturer, isActive: false }],
    })
    render(<DepartmentLecturerAssignmentPage />)
    const remove = await screen.findByRole('button', { name: 'Gỡ phân công Nguyễn An' })
    fireEvent.click(remove)
    expect(screen.getByRole('alertdialog').textContent).toContain('Gỡ phân công chỉ thu hồi quyền')
    fireEvent.click(screen.getByRole('button', { name: 'Hủy' }))
    expect(mocks.sync).not.toHaveBeenCalled()
    fireEvent.click(remove)
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận' }))
    await waitFor(() => expect(mocks.sync).toHaveBeenCalledWith(offering.courseOfferingId, []))
    await screen.findByText('Chưa phân công giảng viên cho môn trong học kỳ này.')
  })

  it('keeps the existing assignment and displays a forbidden response when saving fails', async () => {
    mocks.sync.mockRejectedValue({ detail: 'Không có quyền trên môn này.' })
    render(<DepartmentLecturerAssignmentPage />)
    fireEvent.click(await screen.findByRole('button', { name: 'Gỡ phân công Nguyễn An' }))
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận' }))
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toContain('Không có quyền trên môn này.'),
    )
    expect(screen.getByText('Nguyễn An')).toBeTruthy()
  })

  it('does not offer an already assigned lecturer again', async () => {
    mocks.search.mockResolvedValue([
      { id: lecturer.lecturerId, fullName: lecturer.fullName, email: lecturer.email },
    ])
    render(<DepartmentLecturerAssignmentPage />)
    await screen.findByRole('button', { name: 'Gỡ phân công Nguyễn An' })
    fireEvent.click(screen.getByRole('button', { name: 'Thêm phân công' }))
    fireEvent.change(screen.getByLabelText('Tìm giảng viên'), {
      target: { value: 'an' },
    })
    await screen.findByText(
      'Không có giảng viên phù hợp chưa được phân công.',
    )
    expect(screen.queryByRole('option', { name: 'Nguyễn An — an@example.test' })).toBeNull()
    expect(
      (screen.getByRole('button', { name: 'Thêm giảng viên' }) as HTMLButtonElement).disabled,
    ).toBe(true)
  })

  it('keeps Add dialog open and shows RFC 7807 error when adding assignment fails', async () => {
    mocks.sync.mockRejectedValueOnce({ detail: 'Không thể lưu phân công vào học kỳ đã đóng.' })
    render(<DepartmentLecturerAssignmentPage />)
    await screen.findByRole('button', { name: 'Gỡ phân công Nguyễn An' })
    fireEvent.click(screen.getByRole('button', { name: 'Thêm phân công' }))
    fireEvent.change(screen.getByLabelText('Tìm giảng viên'), {
      target: { value: 'binh' },
    })
    fireEvent.click(await screen.findByRole('option', { name: 'Trần Bình — binh@example.test' }))
    fireEvent.click(screen.getByRole('button', { name: 'Thêm giảng viên' }))
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận' }))

    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toContain(
        'Không thể lưu phân công vào học kỳ đã đóng.',
      ),
    )
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  it('does not hang the searching spinner when typing trailing whitespace after a 2+ char query', async () => {
    mocks.search.mockResolvedValue([candidate])
    render(<DepartmentLecturerAssignmentPage />)
    await screen.findByRole('button', { name: 'Gỡ phân công Nguyễn An' })
    fireEvent.click(screen.getByRole('button', { name: 'Thêm phân công' }))
    await screen.findByRole('option', { name: 'Trần Bình — binh@example.test' })

    const input = screen.getByLabelText('Tìm giảng viên')
    fireEvent.change(input, { target: { value: 'bi' } })
    await waitFor(() =>
      expect(mocks.search).toHaveBeenCalledWith(
        offering.courseOfferingId,
        'bi',
        expect.any(AbortSignal),
      ),
    )
    await waitFor(() => expect(screen.queryByText('Đang tìm giảng viên')).toBeNull())
    const callCountBeforeSpace = mocks.search.mock.calls.length

    fireEvent.change(input, { target: { value: 'bi ' } })
    expect(screen.queryByText('Đang tìm giảng viên')).toBeNull()
    expect(screen.getByRole('button', { name: 'Xóa tìm kiếm' })).toBeTruthy()
    expect(screen.getByRole('option', { name: 'Trần Bình — binh@example.test' })).toBeTruthy()
    expect(mocks.search).toHaveBeenCalledTimes(callCountBeforeSpace)
  })

  it('clears initial directoryError once a remote search succeeds', async () => {
    mocks.search.mockImplementation(async (_offeringId: string, query = '') => {
      if (!query) throw { detail: 'Tạm thời không tải được danh bạ.' }
      return [candidate]
    })
    render(<DepartmentLecturerAssignmentPage />)
    await screen.findByRole('button', { name: 'Gỡ phân công Nguyễn An' })
    fireEvent.click(screen.getByRole('button', { name: 'Thêm phân công' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('Tạm thời không tải được danh bạ.')

    fireEvent.change(screen.getByLabelText('Tìm giảng viên'), { target: { value: 'binh' } })
    expect(await screen.findByRole('option', { name: 'Trần Bình — binh@example.test' })).toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('supports assigning multiple lecturers in a single batch and keeps checked selections across searches', async () => {
    mocks.search.mockImplementation(async (_offeringId: string, query = '') => {
      if (!query) return [candidate, secondCandidate]
      return query.includes('cuong') ? [secondCandidate] : [candidate]
    })
    mocks.sync.mockResolvedValue({
      courseOfferingId: offering.courseOfferingId,
      lecturers: [
        lecturer,
        {
          ...lecturer,
          lecturerId: candidate.id,
          fullName: candidate.fullName,
          email: candidate.email,
        },
        {
          ...lecturer,
          lecturerId: secondCandidate.id,
          fullName: secondCandidate.fullName,
          email: secondCandidate.email,
        },
      ],
    })

    render(<DepartmentLecturerAssignmentPage />)
    await screen.findByRole('button', { name: 'Gỡ phân công Nguyễn An' })
    fireEvent.click(screen.getByRole('button', { name: 'Thêm phân công' }))

    fireEvent.click(await screen.findByRole('option', { name: 'Trần Bình — binh@example.test' }))
    fireEvent.change(screen.getByLabelText('Tìm giảng viên'), { target: { value: 'cuong' } })
    fireEvent.click(await screen.findByRole('option', { name: 'Lê Cường — cuong@example.test' }))

    fireEvent.click(screen.getByRole('button', { name: 'Thêm 2 giảng viên' }))
    const dialog = screen.getByRole('alertdialog')
    expect(dialog.textContent).toContain('Phân công 2 giảng viên')
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận' }))

    await waitFor(() =>
      expect(mocks.sync).toHaveBeenCalledWith(offering.courseOfferingId, [
        lecturer.lecturerId,
        candidate.id,
        secondCandidate.id,
      ]),
    )
    await screen.findByRole('button', { name: 'Gỡ phân công Lê Cường' })
  })

  it('toggles Select All and keeps main page actions enabled after dismissing an add error', async () => {
    mocks.search.mockResolvedValue([candidate, secondCandidate])
    mocks.sync.mockRejectedValueOnce({ detail: 'Học kỳ đã đóng.' })

    render(<DepartmentLecturerAssignmentPage />)
    await screen.findByRole('button', { name: 'Gỡ phân công Nguyễn An' })
    fireEvent.click(screen.getByRole('button', { name: 'Thêm phân công' }))

    await screen.findByRole('option', { name: 'Trần Bình — binh@example.test' })
    fireEvent.click(screen.getByRole('button', { name: 'Chọn tất cả' }))
    expect(screen.getByRole('button', { name: 'Bỏ chọn tất cả' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Thêm 2 giảng viên' })).toBeEnabled()

    fireEvent.click(screen.getByRole('button', { name: 'Thêm 2 giảng viên' }))
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Học kỳ đã đóng.')

    // Closing the modal clears modal-scoped addError and leaves main page buttons fully usable
    fireEvent.click(screen.getByRole('button', { name: 'Hủy' }))
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByRole('button', { name: 'Thêm phân công' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Gỡ phân công Nguyễn An' })).toBeEnabled()
  })

  it('picks current active semester via classService.listSemesters instead of blindly selecting offerings[0]', async () => {
    const pastOffering = {
      ...offering,
      courseOfferingId: 'offering-past',
      semesterId: 'past',
      semesterCode: 'SP24',
    }
    const currentOffering = {
      ...offering,
      courseOfferingId: 'offering-current',
      semesterId: 'current',
      semesterCode: 'CUR26',
    }
    mocks.offerings.mockResolvedValue([pastOffering, currentOffering])
    mocks.listSemesters.mockResolvedValue([
      {
        id: 'past',
        code: 'SP24',
        name: 'Spring 2024',
        startDate: '2024-01-01',
        endDate: '2024-04-30',
        isActive: false,
      },
      {
        id: 'current',
        code: 'CUR26',
        name: 'Current Term',
        startDate: '2020-01-01',
        endDate: '2099-12-31',
        isActive: true,
      },
    ])

    render(<DepartmentLecturerAssignmentPage />)
    await waitFor(() =>
      expect(mocks.assignments).toHaveBeenCalledWith('offering-current', expect.any(AbortSignal)),
    )
  })

  it('hides EmptyState when offerings or assignments fail to load and supports retry on failed remote search', async () => {
    mocks.offerings.mockRejectedValueOnce({ detail: 'Lỗi tải môn học phụ trách' })
    const { unmount } = render(<DepartmentLecturerAssignmentPage />)

    expect(await screen.findByRole('alert')).toHaveTextContent('Lỗi tải môn học phụ trách')
    expect(screen.queryByText('Chưa có môn được mở thuộc phạm vi phụ trách.')).toBeNull()
    unmount()

    mocks.offerings.mockResolvedValue([offering])
    mocks.assignments.mockRejectedValueOnce({ detail: 'Lỗi tải danh sách phân công' })
    const { unmount: unmount2 } = render(<DepartmentLecturerAssignmentPage />)
    expect(await screen.findByRole('alert')).toHaveTextContent('Lỗi tải danh sách phân công')
    expect(screen.queryByText('Chưa phân công giảng viên cho môn trong học kỳ này.')).toBeNull()
    unmount2()

    let remoteAttempts = 0
    mocks.assignments.mockResolvedValue([lecturer])
    mocks.search.mockImplementation(async (_offeringId: string, query = '') => {
      if (!query) return [candidate, secondCandidate]
      remoteAttempts += 1
      if (remoteAttempts === 1) throw { detail: 'Lỗi tìm kiếm từ máy chủ' }
      return [candidate]
    })

    render(<DepartmentLecturerAssignmentPage />)
    await screen.findByRole('button', { name: 'Gỡ phân công Nguyễn An' })
    fireEvent.click(screen.getByRole('button', { name: 'Thêm phân công' }))
    await screen.findByRole('option', { name: 'Trần Bình — binh@example.test' })

    fireEvent.change(screen.getByLabelText('Tìm giảng viên'), { target: { value: 'binh' } })
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Lỗi tìm kiếm từ máy chủ')
    expect(screen.queryByRole('option', { name: 'Trần Bình — binh@example.test' })).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Thử lại' }))
    expect(await screen.findByRole('option', { name: 'Trần Bình — binh@example.test' })).toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()
  })
})
