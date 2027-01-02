import { ToastHost } from '@/components/common/toast'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { AdminUsersPage } from '../AdminUsersPage'
import { adminService, type AdminUserItem } from '@/services/admin.service'

vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({
    user: { id: 'admin-self', role: 'Admin', email: 'admin@fpt.edu.vn', fullName: 'Admin Self' },
  }),
}))

vi.mock('@/services/admin.service', () => ({
  DEFAULT_ADMIN_PAGE_SIZE: 20,
  adminService: {
    getUsers: vi.fn(),
    createUser: vi.fn(),
    updateUser: vi.fn(),
    updateUserRole: vi.fn(),
    updateUserStatus: vi.fn(),
    resetUserPassword: vi.fn(),
  },
}))

const sampleUser = {
  id: 'user-1',
  email: 'sv01@fpt.edu.vn',
  fullName: 'Nguyễn Văn A',
  studentCode: 'SE180101',
  username: 'anvse180101',
  role: 'student',
  isActive: true,
  mustChangePassword: true,
  createdAt: '2026-10-01T00:00:00Z',
  updatedAt: '2026-10-01T00:00:00Z',
}

describe('AdminUsersPage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(adminService.getUsers).mockResolvedValue({
      items: [sampleUser],
      totalCount: 1,
      page: 1,
      pageSize: 20,
      totalPages: 1,
    })
  })

  it('restores filters and page from URL search params on mount', async () => {
    render(
      <MemoryRouter initialEntries={['/admin/users?q=sv01&role=student&status=active&page=2']}>
        <AdminUsersPage />
      </MemoryRouter>,
    )

    await waitFor(() => {
      expect(adminService.getUsers).toHaveBeenCalledWith({
        search: 'sv01',
        role: 'student',
        isActive: true,
        page: 2,
        pageSize: 20,
      })
    })
    expect(screen.getByPlaceholderText(/Tìm email/i)).toHaveValue('sv01')
  })

  it('creates user without dead department field and maps RFC 7807 field errors', async () => {
    vi.mocked(adminService.createUser).mockRejectedValueOnce({
      status: 400,
      detail: 'Dữ liệu tạo tài khoản không hợp lệ.',
      errors: {
        Email: ['Email đã được sử dụng.'],
      },
    })

    render(
      <MemoryRouter>
        <AdminUsersPage />
      </MemoryRouter>,
    )

    await screen.findAllByText('Nguyễn Văn A')
    fireEvent.click(screen.getByRole('button', { name: /Tạo tài khoản mới/i }))

    expect(screen.queryByLabelText(/Phòng ban|Department/i)).toBeNull()
    expect(screen.getByText(/đổi mật khẩu ngay lần đăng nhập đầu tiên/i)).toBeInTheDocument()

    fireEvent.change(screen.getByLabelText(/Email đăng nhập/i), {
      target: { value: 'new@fpt.edu.vn' },
    })
    fireEvent.change(screen.getByLabelText(/Họ và tên/i), {
      target: { value: 'Sinh Viên Mới' },
    })
    fireEvent.change(screen.getByLabelText(/Mật khẩu tạm thời/i), {
      target: { value: 'Temp#2026' },
    })
    fireEvent.change(screen.getByLabelText(/Mã sinh viên/i), {
      target: { value: 'se180202' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Tạo tài khoản' }))

    await waitFor(() => {
      expect(adminService.createUser).toHaveBeenCalledWith({
        email: 'new@fpt.edu.vn',
        fullName: 'Sinh Viên Mới',
        password: 'Temp#2026',
        role: 'student',
        studentCode: 'SE180202',
      })
    })
    expect(await screen.findByText('Email đã được sử dụng.')).toBeInTheDocument()

    fireEvent.keyDown(window, { key: 'Escape' })
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull()
    })
  })

  it('disables Edit Role and Lock buttons with tooltips for self account and handles 409 conflicts on other accounts', async () => {
    vi.mocked(adminService.getUsers).mockResolvedValue({
      items: [
        { ...sampleUser, id: 'admin-self', email: 'admin@fpt.edu.vn', role: 'admin', studentCode: null },
        { ...sampleUser, id: 'admin-other', email: 'other@fpt.edu.vn', fullName: 'Admin Other', role: 'admin', studentCode: null },
      ],
      totalCount: 2,
      page: 1,
      pageSize: 20,
      totalPages: 1,
    })
    vi.mocked(adminService.updateUserRole).mockRejectedValueOnce({
      status: 409,
      detail: 'CONFLICT: Không thể hạ quyền quản trị viên cuối cùng.',
    })
    vi.mocked(adminService.updateUserStatus).mockRejectedValueOnce({
      status: 409,
      detail: 'CONFLICT: Không thể khóa tài khoản quản trị viên cuối cùng.',
    })

    render(
      <MemoryRouter>
        <AdminUsersPage />
      </MemoryRouter>,
    )

    const roleButtons = await screen.findAllByRole('button', { name: 'Đổi vai trò' })
    const lockButtons = screen.getAllByRole('button', { name: /^Khóa/ })

    // Self row buttons are disabled with clear tooltip
    expect(roleButtons[0]).toBeDisabled()
    expect(roleButtons[0]).toHaveAttribute('title', 'Không thể tự đổi vai trò của tài khoản đang đăng nhập')
    expect(lockButtons[0]).toBeDisabled()
    expect(lockButtons[0]).toHaveAttribute('title', 'Không thể tự khóa tài khoản đang đăng nhập')

    // Non-self row still handles 409 errors cleanly in dialogs
    fireEvent.click(roleButtons[1])
    fireEvent.click(screen.getByRole('button', { name: 'Lưu vai trò' }))

    const roleAlert = await screen.findByRole('alert')
    expect(roleAlert).not.toHaveTextContent(/\[\d{3}\]/)
    expect(roleAlert).toHaveTextContent('Không thể hạ quyền quản trị viên cuối cùng.')

    fireEvent.keyDown(window, { key: 'Escape' })
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull()
    })

    fireEvent.click(lockButtons[1])
    await screen.findByRole('alertdialog')
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận khóa tài khoản' }))

    await waitFor(() => {
      expect(adminService.updateUserStatus).toHaveBeenCalledWith('admin-other', {
        isActive: false,
        reason: undefined,
      })
      const lockAlert = screen.getByRole('alert')
      expect(lockAlert).not.toHaveTextContent(/\[\d{3}\]/)
      expect(lockAlert).toHaveTextContent('Không thể khóa tài khoản quản trị viên cuối cùng.')
    })
    expect(screen.getByRole('alertdialog')).toBeInTheDocument()
  })

  it('renders 403 forbidden banner and 429 amber rate-limit banner with retry recovery', async () => {
    vi.mocked(adminService.getUsers)
      .mockRejectedValueOnce({
        status: 403,
        detail: 'Bạn không có quyền truy cập danh sách người dùng.',
      })
      .mockRejectedValueOnce({
        status: 429,
        detail: 'Quá giới hạn yêu cầu.',
      })
      .mockResolvedValueOnce({
        items: [sampleUser],
        totalCount: 1,
        page: 1,
        pageSize: 20,
        totalPages: 1,
      })

    render(
      <MemoryRouter>
        <AdminUsersPage />
      </MemoryRouter>,
    )

    const forbiddenAlert = await screen.findByRole('alert')
    expect(forbiddenAlert).not.toHaveTextContent(/\[\d{3}\]/)
    expect(forbiddenAlert).toHaveTextContent('Bạn không có quyền truy cập danh sách người dùng.')
    expect(screen.queryByText(/Chưa có tài khoản nào trong hệ thống/i)).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Thử lại' }))

    await waitFor(() => {
      const rateLimitAlert = screen.getByRole('alert')
      expect(rateLimitAlert).not.toHaveTextContent(/\[\d{3}\]/)
      expect(rateLimitAlert).toHaveTextContent('Quá giới hạn yêu cầu.')
      expect(rateLimitAlert.className).toContain('bg-[#fff8eb]')
    })

    fireEvent.click(screen.getByRole('button', { name: 'Thử lại' }))

    expect((await screen.findAllByText('Nguyễn Văn A')).length).toBeGreaterThan(0)
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('renders empty state and 401 re-login state when unauthorized', async () => {
    vi.mocked(adminService.getUsers)
      .mockResolvedValueOnce({ items: [], totalCount: 0, page: 1, pageSize: 20, totalPages: 0 })
      .mockRejectedValueOnce({ status: 401, detail: 'Phiên đăng nhập hết hạn.' })

    render(
      <MemoryRouter>
        <AdminUsersPage />
      </MemoryRouter>,
    )

    await screen.findByText(/Chưa có tài khoản nào trong hệ thống/i)
    fireEvent.click(screen.getByRole('button', { name: 'Làm mới' }))

    await waitFor(() => {
      expect(screen.getByRole('link', { name: 'Đăng nhập lại' })).toHaveAttribute('href', '/login')
    })
    expect(screen.queryByText(/Chưa có tài khoản nào trong hệ thống/i)).toBeNull()
  })

  it('validates and submits resetUserPassword with inline FieldError and 400/422 mapping', async () => {
    vi.mocked(adminService.resetUserPassword)
      .mockRejectedValueOnce({
        status: 422,
        detail: 'Mật khẩu tạm thời không đạt chính sách bảo mật.',
        errors: {
          TemporaryPassword: ['Mật khẩu phải chứa chữ hoa và số.'],
        },
      })
      .mockResolvedValueOnce({
        ...sampleUser,
        mustChangePassword: true,
      })

    render(
      <MemoryRouter>
        <ToastHost />
        <AdminUsersPage />
      </MemoryRouter>,
    )

    const resetBtns = await screen.findAllByRole('button', { name: 'Cấp lại MK' })
    fireEvent.click(resetBtns[0])

    // Client validation (< 8 chars)
    fireEvent.change(screen.getByLabelText(/Mật khẩu tạm thời mới/i), {
      target: { value: 'short' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận cấp lại' }))
    expect(screen.getByText(/Mật khẩu tạm thời phải từ 8 đến 128 ký tự/i)).toBeInTheDocument()
    expect(adminService.resetUserPassword).not.toHaveBeenCalled()

    // Server 422 field error mapping
    fireEvent.change(screen.getByLabelText(/Mật khẩu tạm thời mới/i), {
      target: { value: 'password123' },
    })
    fireEvent.change(screen.getByLabelText(/Lý do cấp lại/i), {
      target: { value: 'Quên mật khẩu' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận cấp lại' }))

    await waitFor(() => {
      expect(screen.getByText('Mật khẩu phải chứa chữ hoa và số.')).toBeInTheDocument()
    })

    // Valid submit
    fireEvent.change(screen.getByLabelText(/Mật khẩu tạm thời mới/i), {
      target: { value: 'TempPass#2026' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận cấp lại' }))

    await waitFor(() => {
      expect(adminService.resetUserPassword).toHaveBeenLastCalledWith('user-1', {
        temporaryPassword: 'TempPass#2026',
        reason: 'Quên mật khẩu',
      })
      expect(screen.getAllByRole('status').at(-1)).toHaveTextContent(/buộc đổi mật khẩu khi đăng nhập/i)
    })
  })

  it('toggles password visibility with eye icons in create-user and reset-password dialogs and resets state on reopen', async () => {
    render(
      <MemoryRouter>
        <AdminUsersPage />
      </MemoryRouter>,
    )

    await screen.findAllByText('Nguyễn Văn A')

    // Create user modal eye toggle
    fireEvent.click(screen.getByRole('button', { name: /Tạo tài khoản mới/i }))
    const createPwd = screen.getByLabelText(/Mật khẩu tạm thời \(tối thiểu 8 ký tự\)/i) as HTMLInputElement
    expect(createPwd.type).toBe('password')
    fireEvent.click(screen.getByRole('button', { name: 'Hiện mật khẩu' }))
    expect(createPwd.type).toBe('text')
    fireEvent.keyDown(window, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())

    // Reopen create modal -> must reset back to password
    fireEvent.click(screen.getByRole('button', { name: /Tạo tài khoản mới/i }))
    expect((screen.getByLabelText(/Mật khẩu tạm thời \(tối thiểu 8 ký tự\)/i) as HTMLInputElement).type).toBe('password')
    fireEvent.keyDown(window, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())

    // Reset password modal eye toggle
    const resetBtns = screen.getAllByRole('button', { name: 'Cấp lại MK' })
    fireEvent.click(resetBtns[0])
    const resetPwd = screen.getByLabelText(/Mật khẩu tạm thời mới \(8–128 ký tự\)/i) as HTMLInputElement
    expect(resetPwd.type).toBe('password')
    fireEvent.click(screen.getByRole('button', { name: 'Hiện mật khẩu' }))
    expect(resetPwd.type).toBe('text')
    fireEvent.keyDown(window, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())

    // Reopen reset modal -> must reset back to password
    fireEvent.click(screen.getAllByRole('button', { name: 'Cấp lại MK' })[0])
    expect((screen.getByLabelText(/Mật khẩu tạm thời mới \(8–128 ký tự\)/i) as HTMLInputElement).type).toBe('password')
  })

  it('normalizes PascalCase roles for short labels, edit-role select pre-selection, and submission', async () => {
    vi.mocked(adminService.getUsers).mockResolvedValue({
      items: [
        {
          ...sampleUser,
          id: 'user-head',
          email: 'head.se@fpt.edu.vn',
          fullName: 'Trưởng Bộ Môn SE',
          studentCode: null,
          role: 'DepartmentHead',
        },
        {
          ...sampleUser,
          id: 'user-eo',
          email: 'eo@fpt.edu.vn',
          fullName: 'Cán Bộ Khảo Thí',
          studentCode: null,
          role: 'ExaminationOfficer',
        },
      ],
      totalCount: 2,
      page: 1,
      pageSize: 20,
      totalPages: 1,
    })
    vi.mocked(adminService.updateUserRole).mockResolvedValueOnce({
      ...sampleUser,
      id: 'user-head',
      email: 'head.se@fpt.edu.vn',
      fullName: 'Trưởng Bộ Môn SE',
      studentCode: null,
      role: 'department_head',
    })

    render(
      <MemoryRouter>
        <AdminUsersPage />
      </MemoryRouter>,
    )

    await screen.findAllByText('Trưởng Bộ Môn SE')
    expect(screen.getAllByText('Trưởng BM').length).toBeGreaterThan(0)
    expect(screen.getAllByText('Khảo thí').length).toBeGreaterThan(0)

    const roleButtons = screen.getAllByRole('button', { name: 'Đổi vai trò' })
    fireEvent.click(roleButtons[0])

    const roleSelect = screen.getByLabelText('Vai trò mới') as HTMLSelectElement
    expect(roleSelect.value).toBe('department_head')

    fireEvent.click(screen.getByRole('button', { name: 'Lưu vai trò' }))

    await waitFor(() => {
      expect(adminService.updateUserRole).toHaveBeenCalledWith('user-head', {
        role: 'department_head',
      })
    })
  })

  it('R2: supports optional username for non-student roles with validation, lowercase normalization, student role switch clear, and 422/409 mapping', async () => {
    vi.mocked(adminService.createUser)
      .mockRejectedValueOnce({
        status: 422,
        detail: 'Tên đăng nhập không hợp lệ.',
        errors: { Username: ['Tên đăng nhập chứa từ khóa cấm.'] },
      })
      .mockRejectedValueOnce({
        status: 409,
        detail: 'CONFLICT: Tên đăng nhập đã tồn tại trong hệ thống.',
      })
      .mockResolvedValueOnce({
        ...sampleUser,
        id: 'user-lec-1',
        email: 'lec01@fpt.edu.vn',
        fullName: 'Giảng Viên 01',
        studentCode: null,
        username: 'giangvien.se',
        role: 'lecturer',
      })
      .mockResolvedValueOnce({
        ...sampleUser,
        id: 'user-dh-1',
        email: 'dh01@fpt.edu.vn',
        fullName: 'Trưởng BM 01',
        studentCode: null,
        username: null,
        role: 'department_head',
      })

    render(
      <MemoryRouter>
        <AdminUsersPage />
      </MemoryRouter>,
    )

    await screen.findAllByText('Nguyễn Văn A')
    fireEvent.click(screen.getByRole('button', { name: /Tạo tài khoản mới/i }))

    // Switch role to lecturer -> username input appears
    fireEvent.change(screen.getByLabelText(/Vai trò tài khoản/i), { target: { value: 'lecturer' } })
    const usernameInput = screen.getByLabelText(/Tên đăng nhập/i) as HTMLInputElement
    expect(screen.queryByLabelText(/Mã sinh viên/i)).toBeNull()

    // Client validation: < 3 chars & invalid chars
    fireEvent.change(screen.getByLabelText(/Email đăng nhập/i), {
      target: { value: 'lec01@fpt.edu.vn' },
    })
    fireEvent.change(screen.getByLabelText(/Họ và tên/i), {
      target: { value: 'Giảng Viên 01' },
    })
    fireEvent.change(screen.getByLabelText(/Mật khẩu tạm thời/i), {
      target: { value: 'Temp#2026' },
    })
    fireEvent.change(usernameInput, { target: { value: 'ab' } })
    fireEvent.click(screen.getByRole('button', { name: 'Tạo tài khoản' }))
    expect(screen.getByText('Tên đăng nhập phải từ 3 đến 32 ký tự.')).toBeInTheDocument()
    expect(adminService.createUser).not.toHaveBeenCalled()

    fireEvent.change(usernameInput, { target: { value: 'gv@invalid' } })
    fireEvent.click(screen.getByRole('button', { name: 'Tạo tài khoản' }))
    expect(screen.getByText(/Tên đăng nhập chỉ được chứa chữ thường/i)).toBeInTheDocument()
    expect(adminService.createUser).not.toHaveBeenCalled()

    // Switching back to student clears username and switching back to lecturer stays cleared
    fireEvent.change(usernameInput, { target: { value: '  GiangVien.SE  ' } })
    fireEvent.change(screen.getByLabelText(/Vai trò tài khoản/i), { target: { value: 'student' } })
    fireEvent.change(screen.getByLabelText(/Vai trò tài khoản/i), { target: { value: 'lecturer' } })
    expect((screen.getByLabelText(/Tên đăng nhập/i) as HTMLInputElement).value).toBe('')

    // Submit with normalized lowercase username -> 422 -> 409 -> success
    fireEvent.change(screen.getByLabelText(/Tên đăng nhập/i), {
      target: { value: '  GiangVien.SE  ' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Tạo tài khoản' }))

    await waitFor(() => {
      expect(adminService.createUser).toHaveBeenCalledWith({
        email: 'lec01@fpt.edu.vn',
        fullName: 'Giảng Viên 01',
        password: 'Temp#2026',
        role: 'lecturer',
        username: 'giangvien.se',
      })
      expect(screen.getByText('Tên đăng nhập chứa từ khóa cấm.')).toBeInTheDocument()
    })

    fireEvent.click(screen.getByRole('button', { name: 'Tạo tài khoản' }))
    await waitFor(() => {
      const alert = screen.getByRole('alert')
      expect(alert).toHaveTextContent('Tên đăng nhập đã tồn tại trong hệ thống.')
      expect(alert).not.toHaveTextContent(/\[\d{3}\]/)
    })

    fireEvent.click(screen.getByRole('button', { name: 'Tạo tài khoản' }))
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull()
    })

    // Blank username for non-student omits username key
    fireEvent.click(screen.getByRole('button', { name: /Tạo tài khoản mới/i }))
    fireEvent.change(screen.getByLabelText(/Vai trò tài khoản/i), {
      target: { value: 'department_head' },
    })
    fireEvent.change(screen.getByLabelText(/Email đăng nhập/i), {
      target: { value: 'dh01@fpt.edu.vn' },
    })
    fireEvent.change(screen.getByLabelText(/Họ và tên/i), {
      target: { value: 'Trưởng BM 01' },
    })
    fireEvent.change(screen.getByLabelText(/Mật khẩu tạm thời/i), {
      target: { value: 'Temp#2026' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Tạo tài khoản' }))

    await waitFor(() => {
      expect(adminService.createUser).toHaveBeenLastCalledWith({
        email: 'dh01@fpt.edu.vn',
        fullName: 'Trưởng BM 01',
        password: 'Temp#2026',
        role: 'department_head',
      })
    })
  })

  it('R3: edits student profile keeping username read-only and shows auth_version notice on email change', async () => {
    vi.mocked(adminService.updateUser).mockResolvedValueOnce({
      ...sampleUser,
      email: 'sv01.updated@fpt.edu.vn',
      fullName: 'Nguyễn Văn A Updated',
      studentCode: 'SE180199',
    })

    render(
      <MemoryRouter>
        <ToastHost />
        <AdminUsersPage />
      </MemoryRouter>,
    )

    const editBtns = await screen.findAllByRole('button', { name: 'Sửa' })
    fireEvent.click(editBtns[0])

    const dialog = screen.getByRole('dialog')
    expect(dialog).toHaveTextContent('@anvse180101')
    expect(screen.queryByLabelText(/Tên đăng nhập/i)).toBeNull()

    fireEvent.change(screen.getByLabelText(/Email đăng nhập/i), {
      target: { value: '  SV01.UPDATED@fpt.edu.vn  ' },
    })
    fireEvent.change(screen.getByLabelText(/Họ và tên/i), {
      target: { value: 'Nguyễn Văn A Updated' },
    })
    fireEvent.change(screen.getByLabelText(/Mã sinh viên \(MSSV\)/i), {
      target: { value: 'se180199' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Lưu thay đổi' }))

    await waitFor(() => {
      expect(adminService.updateUser).toHaveBeenCalledWith('user-1', {
        email: 'sv01.updated@fpt.edu.vn',
        fullName: 'Nguyễn Văn A Updated',
        studentCode: 'SE180199',
      })
      expect(screen.getAllByRole('status').at(-1)).toHaveTextContent(
        /đã thu hồi các phiên đăng nhập cũ/i,
      )
    })
  })

  it('R3: edits non-student profile allowing username clear to null and keeps dialog open on 422/409', async () => {
    vi.mocked(adminService.getUsers).mockResolvedValue({
      items: [
        {
          ...sampleUser,
          id: 'user-lec',
          email: 'lec@fpt.edu.vn',
          fullName: 'Giảng Viên Cũ',
          studentCode: null,
          username: 'lec.old',
          role: 'lecturer',
        },
      ],
      totalCount: 1,
      page: 1,
      pageSize: 20,
      totalPages: 1,
    })
    vi.mocked(adminService.updateUser)
      .mockRejectedValueOnce({
        status: 422,
        detail: 'Dữ liệu không hợp lệ.',
        errors: { Username: ['Username không hợp lệ từ server.'] },
      })
      .mockRejectedValueOnce({
        status: 409,
        detail: 'CONFLICT: Email đã thuộc tài khoản khác.',
      })
      .mockResolvedValueOnce({
        ...sampleUser,
        id: 'user-lec',
        email: 'lec@fpt.edu.vn',
        fullName: 'Giảng Viên Mới',
        studentCode: null,
        username: null,
        role: 'lecturer',
      })

    render(
      <MemoryRouter>
        <AdminUsersPage />
      </MemoryRouter>,
    )

    const editBtns = await screen.findAllByRole('button', { name: 'Sửa' })
    fireEvent.click(editBtns[0])

    expect(screen.queryByLabelText(/Mã sinh viên/i)).toBeNull()
    fireEvent.change(screen.getByLabelText(/Họ và tên/i), {
      target: { value: 'Giảng Viên Mới' },
    })
    fireEvent.change(screen.getByLabelText(/Tên đăng nhập/i), {
      target: { value: '   ' },
    })

    fireEvent.click(screen.getByRole('button', { name: 'Lưu thay đổi' }))
    await waitFor(() => {
      expect(adminService.updateUser).toHaveBeenCalledWith('user-lec', {
        email: 'lec@fpt.edu.vn',
        fullName: 'Giảng Viên Mới',
        username: null,
        studentCode: null,
      })
      expect(screen.getByText('Username không hợp lệ từ server.')).toBeInTheDocument()
    })
    expect(screen.getByRole('dialog')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Lưu thay đổi' }))
    await waitFor(() => {
      const alert = screen.getByRole('alert')
      expect(alert).toHaveTextContent('Email đã thuộc tài khoản khác.')
      expect(alert).not.toHaveTextContent(/\[\d{3}\]/)
    })
    expect(screen.getByRole('dialog')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Lưu thay đổi' }))
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull()
    })
  })

  it('R6: validates and normalizes ?role= URL query param against allowed ADMIN_ROLE_OPTIONS', async () => {
    const { unmount } = render(
      <MemoryRouter initialEntries={['/admin/users?role=bogus']}>
        <AdminUsersPage />
      </MemoryRouter>,
    )

    await waitFor(() => {
      expect(adminService.getUsers).toHaveBeenCalledWith(
        expect.objectContaining({ role: undefined }),
      )
    })
    expect(screen.queryByRole('button', { name: 'Xóa bộ lọc' })).toBeNull()
    unmount()

    vi.mocked(adminService.getUsers).mockClear()
    render(
      <MemoryRouter initialEntries={['/admin/users?role=DepartmentHead']}>
        <AdminUsersPage />
      </MemoryRouter>,
    )

    await waitFor(() => {
      expect(adminService.getUsers).toHaveBeenCalledWith(
        expect.objectContaining({ role: 'department_head' }),
      )
    })
  })

  it('BUG-1: requires and submits studentCode when changing a non-student role to student', async () => {
    vi.mocked(adminService.getUsers).mockResolvedValue({
      items: [
        {
          ...sampleUser,
          id: 'user-lec-promote',
          email: 'lec.promote@fpt.edu.vn',
          fullName: 'Giảng Viên Chuyển Role',
          studentCode: null,
          username: 'lec_promote',
          role: 'lecturer',
        },
      ],
      totalCount: 1,
      page: 1,
      pageSize: 20,
      totalPages: 1,
    })
    vi.mocked(adminService.updateUserRole).mockResolvedValueOnce({
      ...sampleUser,
      id: 'user-lec-promote',
      role: 'student',
      studentCode: 'SE180999',
    })

    render(
      <MemoryRouter>
        <AdminUsersPage />
      </MemoryRouter>,
    )

    const roleButtons = await screen.findAllByRole('button', { name: 'Đổi vai trò' })
    fireEvent.click(roleButtons[0])

    expect(screen.queryByLabelText(/Mã sinh viên \(MSSV\)/i)).toBeNull()
    fireEvent.change(screen.getByLabelText('Vai trò mới'), { target: { value: 'student' } })

    const studentCodeInput = screen.getByLabelText(/Mã sinh viên \(MSSV\)/i)
    fireEvent.click(screen.getByRole('button', { name: 'Lưu vai trò' }))
    expect(
      await screen.findByText(/Mã sinh viên là bắt buộc khi gán vai trò sinh viên\./i),
    ).toBeInTheDocument()
    expect(adminService.updateUserRole).not.toHaveBeenCalled()

    fireEvent.change(studentCodeInput, { target: { value: 'se180999' } })
    fireEvent.click(screen.getByRole('button', { name: 'Lưu vai trò' }))

    await waitFor(() =>
      expect(adminService.updateUserRole).toHaveBeenCalledWith('user-lec-promote', {
        role: 'student',
        studentCode: 'SE180999',
      }),
    )
  })

  it('M1: renders 6 distinct RBAC role badge styles, highlights locked users, and distinguishes self badge', async () => {
    vi.mocked(adminService.getUsers).mockResolvedValueOnce({
      items: [
        { ...sampleUser, id: 'admin-self', email: 'admin@fpt.edu.vn', fullName: 'Admin Self', role: 'admin', studentCode: null, isActive: true },
        { ...sampleUser, id: 'u-dh', email: 'dh@fpt.edu.vn', fullName: 'Trưởng BM User', role: 'department_head', studentCode: null, isActive: true },
        { ...sampleUser, id: 'u-eo', email: 'eo@fpt.edu.vn', fullName: 'Khảo Thí User', role: 'examination_officer', studentCode: null, isActive: true },
        { ...sampleUser, id: 'u-pr', email: 'pr@fpt.edu.vn', fullName: 'Giám Thị User', role: 'proctor', studentCode: null, isActive: true },
        { ...sampleUser, id: 'u-lec', email: 'lec@fpt.edu.vn', fullName: 'Giảng Viên User', role: 'lecturer', studentCode: null, isActive: false },
        { ...sampleUser, id: 'u-stu', email: 'stu@fpt.edu.vn', fullName: 'Sinh Viên User', role: 'student', studentCode: 'SE180998', isActive: true },
      ],
      totalCount: 6,
      page: 1,
      pageSize: 20,
      totalPages: 1,
    })

    render(
      <MemoryRouter>
        <AdminUsersPage />
      </MemoryRouter>,
    )

    await screen.findAllByText('Admin Self')

    const roleLabels = ['Quản trị viên', 'Trưởng BM', 'Khảo thí', 'Giám thị', 'Giảng viên', 'Sinh viên']
    const roleClassNames = new Set(
      roleLabels.map((label) => screen.getAllByText(label)[0].className),
    )
    expect(roleClassNames.size).toBe(6)

    const lockedRow = screen.getAllByText('Giảng Viên User')[0].closest('tr')!
    expect(lockedRow).toHaveClass('bg-rose-50')
    const lockedMobileCard = screen.getAllByText('Giảng Viên User')[1].closest('article')!
    expect(lockedMobileCard).toHaveClass('bg-rose-50', 'border-rose-400')

    const selfBadges = screen.getAllByText('Tài khoản hiện tại')
    expect(selfBadges[0]).toHaveClass('bg-[#0F2854]', 'text-white')
    expect(selfBadges[0].className).not.toBe(screen.getAllByText('Quản trị viên')[0].className)
  })

  it('M1-4: optimistically updates @username in user table immediately when updateUser returns new username', async () => {
    let resolveReload!: (value: {
      items: AdminUserItem[]
      totalCount: number
      page: number
      pageSize: number
      totalPages: number
    }) => void
    const deferredReload = new Promise<{
      items: AdminUserItem[]
      totalCount: number
      page: number
      pageSize: number
      totalPages: number
    }>((resolve) => {
      resolveReload = resolve
    })

    const initialLecturer: AdminUserItem = {
      ...sampleUser,
      id: 'user-lec-opt',
      email: 'lec.opt@fpt.edu.vn',
      fullName: 'Giảng Viên Opt',
      studentCode: null,
      username: 'lec.before',
      role: 'lecturer',
    }
    const updatedLecturer: AdminUserItem = {
      ...initialLecturer,
      username: 'lec.after',
    }

    vi.mocked(adminService.getUsers)
      .mockResolvedValueOnce({
        items: [initialLecturer],
        totalCount: 1,
        page: 1,
        pageSize: 20,
        totalPages: 1,
      })
      .mockReturnValueOnce(deferredReload)
    vi.mocked(adminService.updateUser).mockResolvedValueOnce(updatedLecturer)

    render(
      <MemoryRouter>
        <AdminUsersPage />
      </MemoryRouter>,
    )

    await screen.findAllByText('Giảng Viên Opt')
    expect(screen.getAllByText('@lec.before').length).toBeGreaterThan(0)

    fireEvent.click(screen.getAllByRole('button', { name: 'Sửa' })[0])
    fireEvent.change(screen.getByLabelText(/Tên đăng nhập/i), {
      target: { value: 'lec.after' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Lưu thay đổi' }))

    // Even before background loadUsers resolves, optimistic update renders @lec.after
    await waitFor(() => {
      expect(screen.getAllByText('@lec.after').length).toBeGreaterThan(0)
    })

    resolveReload({
      items: [updatedLecturer],
      totalCount: 1,
      page: 1,
      pageSize: 20,
      totalPages: 1,
    })
    await waitFor(() => expect(adminService.getUsers).toHaveBeenCalledTimes(2))
  })

  it('Wave 1.5: enforces >= 2 words for student fullName, maxLength=128 on password, and trims password edges', async () => {
    vi.mocked(adminService.createUser).mockResolvedValueOnce({
      ...sampleUser,
      id: 'user-trim',
      email: 'sv.trim@fpt.edu.vn',
      fullName: 'Nguyễn Minh',
      studentCode: 'SE189999',
    })

    render(
      <MemoryRouter>
        <AdminUsersPage />
      </MemoryRouter>,
    )

    await screen.findAllByText('Nguyễn Văn A')
    fireEvent.click(screen.getByRole('button', { name: /Tạo tài khoản mới/i }))

    const passwordInput = screen.getByLabelText(/Mật khẩu tạm thời \(tối thiểu 8 ký tự\)/i)
    expect(passwordInput).toHaveAttribute('maxLength', '128')

    fireEvent.change(screen.getByLabelText(/Email đăng nhập/i), {
      target: { value: 'sv.trim@fpt.edu.vn' },
    })
    fireEvent.change(screen.getByLabelText(/Họ và tên/i), {
      target: { value: 'Minh' },
    })
    fireEvent.change(passwordInput, {
      target: { value: '   Temp#2026   ' },
    })
    fireEvent.change(screen.getByLabelText(/Mã sinh viên/i), {
      target: { value: 'SE189999' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Tạo tài khoản' }))

    expect(
      await screen.findByText(/Họ và tên sinh viên phải có ít nhất 2 từ/i),
    ).toBeInTheDocument()
    expect(adminService.createUser).not.toHaveBeenCalled()

    fireEvent.change(screen.getByLabelText(/Họ và tên/i), {
      target: { value: '  Nguyễn Minh  ' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Tạo tài khoản' }))

    await waitFor(() => {
      expect(adminService.createUser).toHaveBeenCalledWith({
        email: 'sv.trim@fpt.edu.vn',
        fullName: 'Nguyễn Minh',
        password: 'Temp#2026',
        role: 'student',
        studentCode: 'SE189999',
      })
    })
  })
})
