import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import {
  Eye,
  EyeOff,
  FileSpreadsheet,
  KeyRound,
  Lock,
  Pencil,
  RefreshCw,
  ShieldCheck,
  Unlock,
  UserCheck,
  UserPlus,
  UsersRound,
  UserX,
} from 'lucide-react'
import { EmptyState } from '@/components/common/EmptyState'
import { RoleAvatar } from '@/components/examination-officer/PortalVipPrimitives'
import { FilterDropMenu, type FilterDropMenuOption } from '@/components/common/FilterDropMenu'
import { FieldError } from '@/components/common/formField'
import { fieldInvalidClass } from '@/components/common/formFieldClasses'
import { ListPagination } from '@/components/common/ListPagination'
import { LoadingState } from '@/components/common/LoadingState'
import { SearchField } from '@/components/common/SearchField'
import { SubmitDialogFooter } from '@/components/common/SubmitDialogFooter'
import { ConfirmDialog } from '@/design/ConfirmDialog'
import { FormDialog } from '@/design/overlays'
import { ds } from '@/design/system'
import { useAuth } from '@/hooks/useAuth'
import { useSearchInput } from '@/hooks/useSearchInput'
import { useUrlQueryState } from '@/hooks/useUrlQueryState'
import {
  extractProblemDetails,
  mapProblemFieldErrors,
  type NormalizedProblem,
} from '@/lib/problemDetails'
import { shouldIgnoreRowClick } from '@/lib/interactiveRow'
import { cn } from '@/lib/utils'
import {
  adminService,
  DEFAULT_ADMIN_PAGE_SIZE,
  type AdminUserItem,
  type CreateUserPayload,
  type UpdateUserPayload,
} from '@/services/admin.service'
import {
  ADMIN_ROLE_OPTIONS,
  getAdminRoleBadgeClass,
  getAdminRoleShortLabel,
  normalizeAdminRoleValue,
  USER_STATUS_FILTER_OPTIONS,
} from '@/pages/admin/adminConstants'
import { AdminImportUsersDialog } from '@/pages/admin/AdminImportUsersDialog'
import { AdminPageHeader } from '@/pages/admin/components/AdminPageHeader'
import { AdminStateBanner } from '@/pages/admin/components/AdminStateBanner'
import { adminUi } from '@/pages/admin/components/adminUi'

const ROLE_FILTER_OPTIONS: FilterDropMenuOption[] = [
  { value: '', label: 'Tất cả vai trò' },
  ...ADMIN_ROLE_OPTIONS.map((item) => ({ value: item.value, label: item.shortLabel })),
]

const ADMIN_ROLE_VALUES = new Set(ADMIN_ROLE_OPTIONS.map((item) => item.value))
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const USERNAME_PATTERN = /^[a-z0-9._-]+$/
const STUDENT_CODE_PATTERN = /^[A-Z]{2}[0-9]{6}$/

const STATUS_VALUES = ['all', 'active', 'locked'] as const
type UserStatusFilter = (typeof STATUS_VALUES)[number]

type CreateUserField = 'email' | 'fullName' | 'password' | 'role' | 'studentCode' | 'username'
type EditProfileField = 'email' | 'fullName' | 'username' | 'studentCode'
type ResetPasswordField = 'temporaryPassword' | 'reason'

const CREATE_FIELDS: readonly CreateUserField[] = [
  'email',
  'fullName',
  'password',
  'role',
  'studentCode',
  'username',
]
const EDIT_PROFILE_FIELDS: readonly EditProfileField[] = [
  'email',
  'fullName',
  'username',
  'studentCode',
]
const RESET_FIELDS: readonly ResetPasswordField[] = ['temporaryPassword', 'reason']

function formatDate(raw: string): string {
  const parsed = new Date(raw)
  return Number.isNaN(parsed.getTime()) ? raw : parsed.toLocaleDateString('vi-VN')
}

export function AdminUsersPage() {
  const { user: currentUser } = useAuth()
  const { getString, getEnum, getPage, setParams, resetParams } = useUrlQueryState({
    q: '',
    role: '',
    status: 'all',
    page: 1,
  })

  const urlQuery = getString('q')
  const rawRoleFilter = normalizeAdminRoleValue(getString('role'))
  const roleFilter = ADMIN_ROLE_VALUES.has(rawRoleFilter) ? rawRoleFilter : ''
  const statusFilter: UserStatusFilter = getEnum('status', STATUS_VALUES, 'all')
  const page = getPage('page', 1)

  const searchInput = useSearchInput((nextQuery) => {
    setParams({ q: nextQuery })
  }, urlQuery)

  const [users, setUsers] = useState<AdminUserItem[]>([])
  const [totalCount, setTotalCount] = useState(0)
  const [totalPages, setTotalPages] = useState(0)
  const [loading, setLoading] = useState(true)
  const [listProblem, setListProblem] = useState<NormalizedProblem | null>(null)
  const [statusMessage, setStatusMessage] = useState('')
  const requestIdRef = useRef(0)

  // Create user dialog
  const [showCreateDialog, setShowCreateDialog] = useState(false)
  const [showImportDialog, setShowImportDialog] = useState(false)
  const [createForm, setCreateForm] = useState<CreateUserPayload>({
    email: '',
    fullName: '',
    password: '',
    role: 'student',
    studentCode: '',
    username: '',
  })
  const [createFieldErrors, setCreateFieldErrors] = useState<Partial<Record<CreateUserField, string>>>(
    {},
  )
  const [createDialogProblem, setCreateDialogProblem] = useState<NormalizedProblem | null>(null)
  const [showCreatePassword, setShowCreatePassword] = useState(false)
  const [isCreatingUser, setIsCreatingUser] = useState(false)

  // Edit profile dialog (R3)
  const [editProfileUser, setEditProfileUser] = useState<AdminUserItem | null>(null)
  const [editProfileForm, setEditProfileForm] = useState({
    email: '',
    fullName: '',
    username: '',
    studentCode: '',
  })
  const [editProfileFieldErrors, setEditProfileFieldErrors] = useState<
    Partial<Record<EditProfileField, string>>
  >({})
  const [editProfileProblem, setEditProfileProblem] = useState<NormalizedProblem | null>(null)
  const [isUpdatingProfile, setIsUpdatingProfile] = useState(false)

  // Edit role dialog
  const [editRoleUser, setEditRoleUser] = useState<AdminUserItem | null>(null)
  const [nextRole, setNextRole] = useState('')
  const [nextRoleStudentCode, setNextRoleStudentCode] = useState('')
  const [nextRoleStudentCodeError, setNextRoleStudentCodeError] = useState('')
  const [roleDialogProblem, setRoleDialogProblem] = useState<NormalizedProblem | null>(null)
  const [isUpdatingRole, setIsUpdatingRole] = useState(false)

  // Lock / Unlock confirm dialog
  const [statusUser, setStatusUser] = useState<AdminUserItem | null>(null)
  const [statusReason, setStatusReason] = useState('')
  const [statusDialogProblem, setStatusDialogProblem] = useState<NormalizedProblem | null>(null)
  const [isUpdatingStatus, setIsUpdatingStatus] = useState(false)

  // Reset password dialog
  const [resetPwdUser, setResetPwdUser] = useState<AdminUserItem | null>(null)
  const [tempPassword, setTempPassword] = useState('')
  const [showResetPassword, setShowResetPassword] = useState(false)
  const [resetReason, setResetReason] = useState('')
  const [resetFieldErrors, setResetFieldErrors] = useState<
    Partial<Record<ResetPasswordField, string>>
  >({})
  const [resetDialogProblem, setResetDialogProblem] = useState<NormalizedProblem | null>(null)
  const [isResettingPwd, setIsResettingPwd] = useState(false)
  const mutationPendingRef = useRef(false)

  const loadUsers = useCallback(async (options?: { silent?: boolean }) => {
    const requestId = ++requestIdRef.current
    if (!options?.silent) {
      setLoading(true)
    }
    setListProblem(null)
    try {
      const result = await adminService.getUsers({
        search: urlQuery || undefined,
        role: roleFilter || undefined,
        isActive: statusFilter === 'all' ? undefined : statusFilter === 'active',
        page,
        pageSize: DEFAULT_ADMIN_PAGE_SIZE,
      })
      if (requestId !== requestIdRef.current) return
      setUsers(result.items ?? [])
      setTotalCount(result.totalCount ?? 0)
      setTotalPages(result.totalPages ?? 0)
    } catch (err: unknown) {
      if (requestId !== requestIdRef.current) return
      const parsed = extractProblemDetails(err, 'Không thể tải danh sách người dùng.')
      setListProblem(parsed)
    } finally {
      if (requestId === requestIdRef.current && !options?.silent) {
        setLoading(false)
      }
    }
  }, [page, roleFilter, statusFilter, urlQuery])

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadUsers()
    }, 0)
    return () => {
      window.clearTimeout(timer)
      requestIdRef.current += 1
    }
  }, [loadUsers])

  const hasActiveFilters = Boolean(urlQuery || roleFilter || statusFilter !== 'all')

  const handleOpenCreate = () => {
    setCreateForm({
      email: '',
      fullName: '',
      password: '',
      role: 'student',
      studentCode: '',
      username: '',
    })
    setCreateFieldErrors({})
    setCreateDialogProblem(null)
    setShowCreatePassword(false)
    setShowCreateDialog(true)
  }

  const handleCreateUser = async (event: FormEvent) => {
    event.preventDefault()
    if (isCreatingUser || mutationPendingRef.current) return

    const normalizedEmail = createForm.email.trim().toLowerCase()
    const normalizedFullName = createForm.fullName.trim()
    const normalizedPassword = createForm.password.trim()
    const isStudent = createForm.role === 'student'
    const normalizedStudentCode = createForm.studentCode?.trim().toUpperCase() ?? ''
    const normalizedUsername = createForm.username?.trim().toLowerCase() ?? ''

    const errors: Partial<Record<CreateUserField, string>> = {}
    if (!normalizedEmail) {
      errors.email = 'Vui lòng nhập email tài khoản.'
    } else if (!EMAIL_PATTERN.test(normalizedEmail)) {
      errors.email = 'Email không đúng định dạng.'
    } else if (normalizedEmail.length > 255) {
      errors.email = 'Email tối đa 255 ký tự.'
    }
    if (normalizedFullName.length < 2 || normalizedFullName.length > 150) {
      errors.fullName = 'Họ và tên phải từ 2 đến 150 ký tự.'
    } else if (isStudent && normalizedFullName.split(/\s+/).filter(Boolean).length < 2) {
      errors.fullName = 'Họ và tên sinh viên phải có ít nhất 2 từ (Họ và Tên).'
    }
    if (normalizedPassword.length < 8 || normalizedPassword.length > 128) {
      errors.password = 'Mật khẩu tạm thời phải từ 8 đến 128 ký tự.'
    }
    if (isStudent) {
      if (!normalizedStudentCode) {
        errors.studentCode = 'Vai trò sinh viên bắt buộc nhập Mã sinh viên (MSSV).'
      } else if (!STUDENT_CODE_PATTERN.test(normalizedStudentCode)) {
        errors.studentCode = 'Mã sinh viên phải đúng định dạng 2 chữ cái + 6 chữ số (VD: SE184236).'
      }
    } else if (normalizedUsername) {
      if (normalizedUsername.length < 3 || normalizedUsername.length > 32) {
        errors.username = 'Tên đăng nhập phải từ 3 đến 32 ký tự.'
      } else if (!USERNAME_PATTERN.test(normalizedUsername)) {
        errors.username =
          'Tên đăng nhập chỉ được chứa chữ thường (a-z), số (0-9), dấu chấm (.), gạch dưới (_) và gạch ngang (-).'
      }
    }

    if (Object.keys(errors).length > 0) {
      setCreateFieldErrors(errors)
      return
    }

    mutationPendingRef.current = true
    setIsCreatingUser(true)
    setCreateFieldErrors({})
    setCreateDialogProblem(null)
    try {
      const payload: CreateUserPayload = {
        email: normalizedEmail,
        fullName: normalizedFullName,
        password: normalizedPassword,
        role: createForm.role,
        ...(isStudent
          ? { studentCode: normalizedStudentCode }
          : normalizedUsername
            ? { username: normalizedUsername }
            : {}),
      }
      await adminService.createUser(payload)
      const successMsg = `Đã tạo tài khoản ${normalizedEmail} (buộc đổi mật khẩu lần đầu).`
      setStatusMessage(successMsg)
      setShowCreateDialog(false)
      if (page !== 1) {
        setParams({ page: 1 })
      } else {
        void loadUsers()
      }
    } catch (err: unknown) {
      const parsed = extractProblemDetails(err, 'Không thể tạo tài khoản người dùng.')
      setCreateFieldErrors(
        mapProblemFieldErrors(err, CREATE_FIELDS, {
          email: 'email',
          fullName: 'fullName',
          password: 'password',
          role: 'role',
          studentCode: 'studentCode',
          username: 'username',
        }),
      )
      setCreateDialogProblem(parsed)
    } finally {
      mutationPendingRef.current = false
      setIsCreatingUser(false)
    }
  }

  const handleOpenEditProfile = (item: AdminUserItem) => {
    setEditProfileUser(item)
    setEditProfileForm({
      email: item.email,
      fullName: item.fullName,
      username: item.username ?? '',
      studentCode: item.studentCode ?? '',
    })
    setEditProfileFieldErrors({})
    setEditProfileProblem(null)
  }

  const handleUpdateProfile = async (event: FormEvent) => {
    event.preventDefault()
    if (isUpdatingProfile || mutationPendingRef.current || !editProfileUser) return

    const normalizedEmail = editProfileForm.email.trim().toLowerCase()
    const normalizedFullName = editProfileForm.fullName.trim()
    const isStudent = normalizeAdminRoleValue(editProfileUser.role) === 'student'
    const normalizedStudentCode = editProfileForm.studentCode.trim().toUpperCase()
    const normalizedUsername = editProfileForm.username.trim().toLowerCase()

    const errors: Partial<Record<EditProfileField, string>> = {}
    if (!normalizedEmail) {
      errors.email = 'Vui lòng nhập email tài khoản.'
    } else if (!EMAIL_PATTERN.test(normalizedEmail)) {
      errors.email = 'Email không đúng định dạng.'
    } else if (normalizedEmail.length > 255) {
      errors.email = 'Email tối đa 255 ký tự.'
    }
    if (normalizedFullName.length < 2 || normalizedFullName.length > 150) {
      errors.fullName = 'Họ và tên phải từ 2 đến 150 ký tự.'
    } else if (isStudent && normalizedFullName.split(/\s+/).filter(Boolean).length < 2) {
      errors.fullName = 'Họ và tên sinh viên phải có ít nhất 2 từ (Họ và Tên).'
    }
    if (isStudent) {
      if (!normalizedStudentCode) {
        errors.studentCode = 'Vai trò sinh viên bắt buộc nhập Mã sinh viên (MSSV).'
      } else if (!STUDENT_CODE_PATTERN.test(normalizedStudentCode)) {
        errors.studentCode = 'Mã sinh viên phải đúng định dạng 2 chữ cái + 6 chữ số (VD: SE184236).'
      }
    } else if (normalizedUsername) {
      if (normalizedUsername.length < 3 || normalizedUsername.length > 32) {
        errors.username = 'Tên đăng nhập phải từ 3 đến 32 ký tự.'
      } else if (!USERNAME_PATTERN.test(normalizedUsername)) {
        errors.username =
          'Tên đăng nhập chỉ được chứa chữ thường (a-z), số (0-9), dấu chấm (.), gạch dưới (_) và gạch ngang (-).'
      }
    }

    if (Object.keys(errors).length > 0) {
      setEditProfileFieldErrors(errors)
      return
    }

    mutationPendingRef.current = true
    setIsUpdatingProfile(true)
    setEditProfileFieldErrors({})
    setEditProfileProblem(null)
    try {
      const payload: UpdateUserPayload = {
        email: normalizedEmail,
        fullName: normalizedFullName,
        ...(isStudent
          ? { studentCode: normalizedStudentCode }
          : { username: normalizedUsername || null, studentCode: null }),
      }
      const updated = await adminService.updateUser(editProfileUser.id, payload)
      setUsers((prev) => prev.map((u) => (u.id === updated.id ? updated : u)))
      const emailChanged = normalizedEmail !== editProfileUser.email.trim().toLowerCase()
      const usernameChanged =
        (updated.username?.trim().toLowerCase() || null) !==
        (editProfileUser.username?.trim().toLowerCase() || null)
      const authNotice =
        emailChanged || usernameChanged
          ? ' (đã thu hồi các phiên đăng nhập cũ)'
          : ''
      const successMsg = `Đã cập nhật hồ sơ cho ${updated.email}${authNotice}.`
      setStatusMessage(successMsg)
      setEditProfileUser(null)
      await loadUsers({ silent: true })
    } catch (err: unknown) {
      const parsed = extractProblemDetails(err, 'Không thể cập nhật thông tin tài khoản.')
      setEditProfileFieldErrors(
        mapProblemFieldErrors(err, EDIT_PROFILE_FIELDS, {
          email: 'email',
          fullName: 'fullName',
          username: 'username',
          studentCode: 'studentCode',
        }),
      )
      setEditProfileProblem(parsed)
    } finally {
      mutationPendingRef.current = false
      setIsUpdatingProfile(false)
    }
  }

  const handleOpenEditRole = (item: AdminUserItem) => {
    setEditRoleUser(item)
    setNextRole(normalizeAdminRoleValue(item.role))
    setNextRoleStudentCode(item.studentCode ?? '')
    setNextRoleStudentCodeError('')
    setRoleDialogProblem(null)
  }

  const handleCloseEditRole = () => {
    if (isUpdatingRole) return
    setEditRoleUser(null)
    setNextRoleStudentCode('')
    setNextRoleStudentCodeError('')
    setRoleDialogProblem(null)
  }

  const handleUpdateRole = async (event: FormEvent) => {
    event.preventDefault()
    if (isUpdatingRole || mutationPendingRef.current || !editRoleUser || !nextRole) return

    const normalizedStudentCode = nextRoleStudentCode.trim().toUpperCase()
    if (nextRole === 'student') {
      if (!normalizedStudentCode) {
        setNextRoleStudentCodeError('Mã sinh viên là bắt buộc khi gán vai trò sinh viên.')
        return
      }
      if (!STUDENT_CODE_PATTERN.test(normalizedStudentCode)) {
        setNextRoleStudentCodeError('Mã sinh viên phải theo định dạng 2 chữ cái + 6 chữ số (VD: SE180123).')
        return
      }
    }

    mutationPendingRef.current = true
    setIsUpdatingRole(true)
    setRoleDialogProblem(null)
    setNextRoleStudentCodeError('')
    try {
      await adminService.updateUserRole(
        editRoleUser.id,
        nextRole === 'student'
          ? { role: nextRole, studentCode: normalizedStudentCode }
          : { role: nextRole },
      )
      const successMsg = `Đã đổi vai trò cho ${editRoleUser.fullName} thành ${getAdminRoleShortLabel(nextRole)} và thu hồi phiên đăng nhập cũ.`
      setStatusMessage(successMsg)
      setEditRoleUser(null)
      setNextRoleStudentCode('')
      setNextRoleStudentCodeError('')
      void loadUsers()
    } catch (err: unknown) {
      const parsed = extractProblemDetails(err, 'Không thể cập nhật vai trò người dùng.')
      const mapped = mapProblemFieldErrors(err, ['studentCode'] as const, {
        studentCode: 'studentCode',
      })
      if (mapped.studentCode) {
        setNextRoleStudentCodeError(mapped.studentCode)
      }
      setRoleDialogProblem(parsed)
    } finally {
      mutationPendingRef.current = false
      setIsUpdatingRole(false)
    }
  }

  const handleConfirmToggleStatus = async () => {
    if (isUpdatingStatus || mutationPendingRef.current || !statusUser) return
    const targetActive = !statusUser.isActive

    mutationPendingRef.current = true
    setIsUpdatingStatus(true)
    setStatusDialogProblem(null)
    try {
      await adminService.updateUserStatus(statusUser.id, {
        isActive: targetActive,
        reason: statusReason.trim() || undefined,
      })
      const successMsg = targetActive
        ? `Đã mở khóa tài khoản ${statusUser.email}.`
        : `Đã khóa tài khoản ${statusUser.email} và thu hồi các phiên đăng nhập hiện tại.`
      setStatusMessage(successMsg)
      setStatusUser(null)
      setStatusReason('')
      void loadUsers()
    } catch (err: unknown) {
      const parsed = extractProblemDetails(err, 'Không thể cập nhật trạng thái tài khoản.')
      setStatusDialogProblem(parsed)
    } finally {
      mutationPendingRef.current = false
      setIsUpdatingStatus(false)
    }
  }

  const handleResetPassword = async (event: FormEvent) => {
    event.preventDefault()
    if (isResettingPwd || mutationPendingRef.current || !resetPwdUser) return

    const errors: Partial<Record<ResetPasswordField, string>> = {}
    if (tempPassword.trim().length < 8 || tempPassword.trim().length > 128) {
      errors.temporaryPassword = 'Mật khẩu tạm thời phải từ 8 đến 128 ký tự.'
    }
    if (resetReason.trim().length > 500) {
      errors.reason = 'Lý do cấp lại tối đa 500 ký tự.'
    }

    if (Object.keys(errors).length > 0) {
      setResetFieldErrors(errors)
      return
    }

    mutationPendingRef.current = true
    setIsResettingPwd(true)
    setResetFieldErrors({})
    setResetDialogProblem(null)
    try {
      await adminService.resetUserPassword(resetPwdUser.id, {
        temporaryPassword: tempPassword.trim(),
        reason: resetReason.trim() || undefined,
      })
      const successMsg = `Đã cấp lại mật khẩu tạm thời cho ${resetPwdUser.email} (buộc đổi mật khẩu khi đăng nhập).`
      setStatusMessage(successMsg)
      setResetPwdUser(null)
      setTempPassword('')
      setShowResetPassword(false)
      setResetReason('')
      void loadUsers()
    } catch (err: unknown) {
      const parsed = extractProblemDetails(err, 'Không thể cấp lại mật khẩu tạm thời.')
      setResetFieldErrors(mapProblemFieldErrors(err, RESET_FIELDS))
      setResetDialogProblem(parsed)
    } finally {
      mutationPendingRef.current = false
      setIsResettingPwd(false)
    }
  }

  return (
    <div className={ds.page}>
      <AdminPageHeader
        icon={UsersRound}
        title="Quản lý người dùng"
        count={totalCount}
        description="Tạo tài khoản, cập nhật hồ sơ, phân quyền vai trò, khóa/mở và cấp lại mật khẩu tạm thời."
        actions={
          <>
            <button
              type="button"
              onClick={() => void loadUsers()}
              disabled={loading}
              className={adminUi.btnSecondary}
            >
              <RefreshCw
                className={cn('size-4 motion-reduce:animate-none', loading && 'animate-spin')}
                strokeWidth={1.9}
                aria-hidden="true"
              />
              Làm mới
            </button>
            <button
              type="button"
              onClick={() => setShowImportDialog(true)}
              className={adminUi.btnSecondary}
            >
              <FileSpreadsheet className="size-4" strokeWidth={1.9} aria-hidden="true" />
              Nhập từ Excel
            </button>
            <button type="button" onClick={handleOpenCreate} className={adminUi.btnPrimary}>
              <UserPlus className="size-4" strokeWidth={1.9} aria-hidden="true" />
              Tạo tài khoản mới
            </button>
          </>
        }
      />

      <AdminStateBanner
        problem={listProblem}
        statusMessage={statusMessage}
        onRetry={listProblem ? () => void loadUsers() : undefined}
        onDismiss={() => {
          setListProblem(null)
          setStatusMessage('')
        }}
      />

      <section aria-labelledby="admin-users-list-heading" className={adminUi.card}>
        <h2 id="admin-users-list-heading" className="sr-only">
          Danh sách tài khoản
        </h2>
        {/* Toolbar */}
        <div className={adminUi.toolbar}>
          <div className="relative min-w-0 flex-1 sm:min-w-[220px]">
            <SearchField
              aria-label="Tìm người dùng theo email, họ tên, MSSV hoặc username"
              placeholder="Tìm email, họ tên, MSSV, username…"
              value={searchInput.draft}
              onChange={(event) => searchInput.change(event.target.value)}
              onKeyDown={searchInput.onKeyDown}
              className={adminUi.input}
            />
          </div>

          <FilterDropMenu
            label="Vai trò"
            value={roleFilter}
            options={ROLE_FILTER_OPTIONS}
            onChange={(value) => setParams({ role: value })}
            className="w-full sm:w-48"
            wrapOptions
            buttonClassName={adminUi.filterButton}
          />

          <FilterDropMenu
            label="Trạng thái tài khoản"
            value={statusFilter}
            options={[...USER_STATUS_FILTER_OPTIONS]}
            onChange={(value) => setParams({ status: value })}
            className="w-full sm:w-48"
            wrapOptions
            buttonClassName={adminUi.filterButton}
          />

          {hasActiveFilters ? (
            <button
              type="button"
              onClick={() => {
                searchInput.reset('')
                resetParams(['q', 'role', 'status', 'page'])
              }}
              className={adminUi.btnSubtle}
            >
              Xóa bộ lọc
            </button>
          ) : null}
        </div>

        {loading ? (
          <LoadingState label="Đang tải danh sách tài khoản…" className="min-h-56" />
        ) : listProblem && users.length === 0 ? null : users.length === 0 ? (
          <div className="p-5">
            <EmptyState
              icon={UsersRound}
              title={
                hasActiveFilters
                  ? 'Không tìm thấy tài khoản phù hợp'
                  : 'Chưa có tài khoản nào trong hệ thống'
              }
              description={
                hasActiveFilters
                  ? 'Thử thay đổi từ khóa tìm kiếm, vai trò hoặc trạng thái hoạt động.'
                  : 'Tạo tài khoản đầu tiên để cấp quyền truy cập cho giảng viên, khảo thí hoặc sinh viên.'
              }
              action={
                hasActiveFilters ? (
                  <button
                    type="button"
                    onClick={() => {
                      searchInput.reset('')
                      resetParams(['q', 'role', 'status', 'page'])
                    }}
                    className={adminUi.btnSecondary}
                  >
                    Xóa bộ lọc
                  </button>
                ) : (
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    <button
                      type="button"
                      onClick={() => setShowImportDialog(true)}
                      className={adminUi.btnSecondary}
                    >
                      <FileSpreadsheet className="size-4" strokeWidth={1.9} aria-hidden="true" />
                      Nhập từ Excel
                    </button>
                    <button type="button" onClick={handleOpenCreate} className={adminUi.btnPrimary}>
                      <UserPlus className="size-4" strokeWidth={1.9} aria-hidden="true" />
                      Tạo tài khoản mới
                    </button>
                  </div>
                )
              }
            />
          </div>
        ) : (
          <div key={`${roleFilter}-${statusFilter}-${page}`} className="eo-panel-swap">
            {/* Desktop Table */}
            <div className="hidden overflow-x-auto md:block">
              <table className={adminUi.table}>
                <thead className={adminUi.thead}>
                  <tr>
                    <th className="px-3 py-3">Người dùng</th>
                    <th className="px-2.5 py-3 whitespace-nowrap">Mã định danh</th>
                    <th className="px-2.5 py-3 whitespace-nowrap">Vai trò</th>
                    <th className="px-2.5 py-3 whitespace-nowrap">Trạng thái</th>
                    <th className="px-2.5 py-3 whitespace-nowrap">Ngày tạo</th>
                    <th className="px-3 py-3 text-right whitespace-nowrap">Thao tác</th>
                  </tr>
                </thead>
                <tbody className={adminUi.tbody}>
                  {users.map((item) => {
                    const isSelf = item.id === currentUser?.id
                    return (
                      <tr
                        key={item.id}
                        onClick={(event) => {
                          if (shouldIgnoreRowClick(event)) return
                          handleOpenEditProfile(item)
                        }}
                        className={cn(
                          adminUi.tr,
                          'cursor-pointer',
                          !item.isActive && 'bg-rose-50 hover:bg-rose-100',
                        )}
                      >
                        <td className="max-w-[235px] px-3 py-3">
                          <div className="flex items-center gap-2.5">
                            <RoleAvatar fullName={item.fullName} role={item.role} size="md" />
                            <div className="min-w-0">
                              <p className="text-sm leading-snug font-semibold text-[#0F2854]">
                                {item.fullName}
                                {isSelf ? (
                                  <span className="ml-1.5 inline-flex items-center gap-1 rounded-full border border-[#0F2854] bg-[#0F2854] px-2 py-0.5 text-[11px] font-semibold text-white">
                                    Tài khoản hiện tại
                                  </span>
                                ) : null}
                              </p>
                              <p className="mt-0.5 break-all text-xs text-[#1E3A5F]">{item.email}</p>
                            </div>
                          </div>
                        </td>
                        <td className="px-2.5 py-3 font-mono text-xs font-medium text-[#0F2854]">
                          {item.studentCode ? (
                            <div>
                              <span className="font-semibold text-[#0F2854]">{item.studentCode}</span>
                              {item.username ? (
                                <p className="mt-0.5 text-[11px] text-[#1E3A5F]">@{item.username}</p>
                              ) : null}
                            </div>
                          ) : item.username ? (
                            <span>@{item.username}</span>
                          ) : (
                            '—'
                          )}
                        </td>
                        <td className="px-2.5 py-3 whitespace-nowrap">
                          <span className={cn(getAdminRoleBadgeClass(item.role), 'whitespace-nowrap')}>
                            {getAdminRoleShortLabel(item.role)}
                          </span>
                        </td>
                        <td className="px-2.5 py-3">
                          <div className="flex flex-wrap items-center gap-1">
                            <span
                              className={cn(
                                item.isActive ? adminUi.badgeSuccess : adminUi.badgeDanger,
                                'whitespace-nowrap',
                              )}
                            >
                              {item.isActive ? (
                                <UserCheck className="size-3.5" strokeWidth={1.85} aria-hidden="true" />
                              ) : (
                                <UserX className="size-3.5" strokeWidth={1.85} aria-hidden="true" />
                              )}
                              {item.isActive ? 'Hoạt động' : 'Đã khóa'}
                            </span>
                            {item.mustChangePassword ? (
                              <span className={cn(adminUi.badgeWarning, 'whitespace-nowrap')}>Đổi MK lần đầu</span>
                            ) : null}
                          </div>
                        </td>
                        <td className="px-2.5 py-3 text-xs font-medium whitespace-nowrap text-[#1E3A5F] tabular-nums">
                          {formatDate(item.createdAt)}
                        </td>
                        <td className="px-3 py-3">
                          <div
                            data-row-click-ignore="true"
                            className="grid grid-cols-2 justify-end gap-1 xl:flex xl:flex-nowrap"
                          >
                            <button
                              type="button"
                              onClick={() => handleOpenEditProfile(item)}
                              className={cn(adminUi.btnRowPrimary, 'min-h-8 px-2 text-xs whitespace-nowrap')}
                            >
                              <Pencil className="size-3.5" strokeWidth={1.85} aria-hidden="true" />
                              Sửa
                            </button>
                            <button
                              type="button"
                              disabled={isSelf}
                              title={isSelf ? 'Không thể tự đổi vai trò của tài khoản đang đăng nhập' : undefined}
                              onClick={() => handleOpenEditRole(item)}
                              className={cn(adminUi.btnRowNeutral, 'min-h-8 px-2 text-xs whitespace-nowrap')}
                            >
                              Đổi vai trò
                            </button>
                            <button
                              type="button"
                              disabled={isSelf}
                              title={isSelf ? 'Không thể tự khóa tài khoản đang đăng nhập' : undefined}
                              onClick={() => {
                                setStatusUser(item)
                                setStatusReason('')
                                setStatusDialogProblem(null)
                              }}
                              className={cn(
                                item.isActive ? adminUi.btnRowDanger : adminUi.btnRowSuccess,
                                'min-h-8 px-2 text-xs whitespace-nowrap',
                              )}
                            >
                              {item.isActive ? (
                                <>
                                  <Lock className="size-3.5" strokeWidth={1.85} aria-hidden="true" />
                                  Khóa
                                </>
                              ) : (
                                <>
                                  <Unlock className="size-3.5" strokeWidth={1.85} aria-hidden="true" />
                                  Mở khóa
                                </>
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setResetPwdUser(item)
                                setTempPassword('')
                                setShowResetPassword(false)
                                setResetReason('')
                                setResetFieldErrors({})
                                setResetDialogProblem(null)
                              }}
                              className={cn(adminUi.btnRowNeutral, 'min-h-8 px-2 text-xs whitespace-nowrap')}
                            >
                              <KeyRound className="size-3.5" strokeWidth={1.85} aria-hidden="true" />
                              Cấp lại MK
                            </button>
                          </div>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Card List (zero horizontal overflow at 375px, >= 44px touch targets) */}
            <div className={cn(adminUi.cardWell, 'eo-stagger space-y-3 md:hidden')}>
              {users.map((item) => {
                const isSelf = item.id === currentUser?.id
                return (
                  <article
                    key={item.id}
                    onClick={(event) => {
                      if (shouldIgnoreRowClick(event)) return
                      handleOpenEditProfile(item)
                    }}
                    className={cn(
                      adminUi.mobileCard,
                      'cursor-pointer transition-colors duration-150 hover:border-[#4988C4] hover:bg-[#f2f8fe]',
                      !item.isActive && 'border-rose-400 bg-rose-50 hover:border-rose-500 hover:bg-rose-100',
                    )}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2.5">
                        <RoleAvatar fullName={item.fullName} role={item.role} size="md" />
                        <div className="min-w-0">
                          <p className="text-sm font-bold text-[#0F2854]">{item.fullName}</p>
                          <p className="mt-0.5 text-[13px] text-[#1E3A5F] break-all">{item.email}</p>
                        </div>
                      </div>
                      <span
                        className={cn(
                          'shrink-0',
                          item.isActive ? adminUi.badgeSuccess : adminUi.badgeDanger,
                        )}
                      >
                        {item.isActive ? 'Hoạt động' : 'Đã khóa'}
                      </span>
                    </div>

                    <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-[#1E3A5F]">
                      <span className={getAdminRoleBadgeClass(item.role)}>
                        {getAdminRoleShortLabel(item.role)}
                      </span>
                      {item.mustChangePassword ? (
                        <span className={adminUi.badgeWarning}>Đổi MK lần đầu</span>
                      ) : null}
                      {item.studentCode ? (
                        <span className="font-mono font-semibold text-[#0F2854]">
                          {item.studentCode}
                        </span>
                      ) : null}
                      {item.username ? (
                        <span className="font-mono text-[#1E3A5F]">@{item.username}</span>
                      ) : null}
                      {isSelf ? (
                        <span className="inline-flex items-center gap-1 rounded-full border border-[#0F2854] bg-[#0F2854] px-2.5 py-0.5 text-xs font-semibold text-white">
                          Tài khoản hiện tại
                        </span>
                      ) : null}
                    </div>

                    <div
                      data-row-click-ignore="true"
                      className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4"
                    >
                      <button
                        type="button"
                        onClick={() => handleOpenEditProfile(item)}
                        className={adminUi.btnMobilePrimary}
                      >
                        <Pencil className="size-4" strokeWidth={1.9} aria-hidden="true" />
                        Sửa
                      </button>
                      <button
                        type="button"
                        disabled={isSelf}
                        title={isSelf ? 'Không thể tự đổi vai trò của tài khoản đang đăng nhập' : undefined}
                        onClick={() => handleOpenEditRole(item)}
                        className={adminUi.btnMobileNeutral}
                      >
                        Đổi vai trò
                      </button>
                      <button
                        type="button"
                        disabled={isSelf}
                        title={isSelf ? 'Không thể tự khóa tài khoản đang đăng nhập' : undefined}
                        onClick={() => {
                          setStatusUser(item)
                          setStatusReason('')
                          setStatusDialogProblem(null)
                        }}
                        className={
                          item.isActive ? adminUi.btnMobileDanger : adminUi.btnMobileSuccess
                        }
                      >
                        {item.isActive ? 'Khóa' : 'Mở khóa'}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setResetPwdUser(item)
                          setTempPassword('')
                          setShowResetPassword(false)
                          setResetReason('')
                          setResetFieldErrors({})
                          setResetDialogProblem(null)
                        }}
                        className={adminUi.btnMobileNeutral}
                      >
                        <KeyRound className="size-4" strokeWidth={1.9} aria-hidden="true" />
                        Cấp lại MK
                      </button>
                    </div>
                  </article>
                )
              })}
            </div>

            {totalPages > 1 ? (
              <ListPagination
                label="Phân trang danh sách người dùng"
                page={page}
                pageCount={Math.max(1, totalPages)}
                onPageChange={(nextPage) => setParams({ page: nextPage })}
              />
            ) : null}
          </div>
        )}
      </section>

      {/* Create User FormDialog */}
      <FormDialog
        open={showCreateDialog}
        onClose={() => {
          if (!isCreatingUser) setShowCreateDialog(false)
        }}
        busy={isCreatingUser}
        variant="calm"
        icon={UserPlus}
        title="Tạo tài khoản người dùng mới"
        footer={
          <SubmitDialogFooter
            form="admin-create-user-form"
            onCancel={() => setShowCreateDialog(false)}
            label="Tạo tài khoản"
            busyLabel="Đang tạo…"
            busy={isCreatingUser}
            icon={UserPlus}
            variant="calm"
          />
        }
      >
        <form id="admin-create-user-form" noValidate onSubmit={handleCreateUser} className="space-y-3">
          <div className={adminUi.infoBox}>
            Tài khoản mới sẽ tự động yêu cầu <strong className="font-semibold text-[#0F2854]">đổi mật khẩu ngay lần đăng nhập đầu tiên</strong>.
          </div>

          {createDialogProblem ? <AdminStateBanner problem={createDialogProblem} /> : null}

          <div>
            <label htmlFor="create-user-email" className={adminUi.label}>
              Email đăng nhập
            </label>
            <input
              id="create-user-email"
              type="email"
              value={createForm.email}
              onChange={(event) => {
                setCreateForm((prev) => ({ ...prev, email: event.target.value }))
                setCreateFieldErrors((prev) => ({ ...prev, email: undefined }))
              }}
              placeholder="name@fpt.edu.vn"
              aria-invalid={Boolean(createFieldErrors.email)}
              className={cn(
                ds.field,
                adminUi.input,
                'mt-1.5',
                createFieldErrors.email && fieldInvalidClass,
              )}
            />
            <FieldError message={createFieldErrors.email} />
          </div>

          <div>
            <label htmlFor="create-user-fullname" className={adminUi.label}>
              Họ và tên
            </label>
            <input
              id="create-user-fullname"
              type="text"
              value={createForm.fullName}
              onChange={(event) => {
                setCreateForm((prev) => ({ ...prev, fullName: event.target.value }))
                setCreateFieldErrors((prev) => ({ ...prev, fullName: undefined }))
              }}
              placeholder="Nguyễn Văn A"
              aria-invalid={Boolean(createFieldErrors.fullName)}
              className={cn(
                ds.field,
                adminUi.input,
                'mt-1.5',
                createFieldErrors.fullName && fieldInvalidClass,
              )}
            />
            <FieldError message={createFieldErrors.fullName} />
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="create-user-role" className={adminUi.label}>
                Vai trò tài khoản
              </label>
              <select
                id="create-user-role"
                value={createForm.role}
                onChange={(event) => {
                  const nextRoleValue = event.target.value
                  setCreateForm((prev) => ({
                    ...prev,
                    role: nextRoleValue,
                    studentCode: nextRoleValue === 'student' ? prev.studentCode : '',
                    username: nextRoleValue === 'student' ? '' : prev.username,
                  }))
                  setCreateFieldErrors((prev) => ({
                    ...prev,
                    role: undefined,
                    studentCode: undefined,
                    username: undefined,
                  }))
                }}
                aria-invalid={Boolean(createFieldErrors.role)}
                className={cn(
                  adminUi.select,
                  'mt-1.5',
                  createFieldErrors.role && fieldInvalidClass,
                )}
              >
                {ADMIN_ROLE_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
              <FieldError message={createFieldErrors.role} />
            </div>

            <div>
              <label htmlFor="create-user-password" className={adminUi.label}>
                Mật khẩu tạm thời (tối thiểu 8 ký tự)
              </label>
              <div className="relative mt-1.5">
                <input
                  id="create-user-password"
                  type={showCreatePassword ? 'text' : 'password'}
                  maxLength={128}
                  value={createForm.password}
                  onChange={(event) => {
                    setCreateForm((prev) => ({ ...prev, password: event.target.value }))
                    setCreateFieldErrors((prev) => ({ ...prev, password: undefined }))
                  }}
                  placeholder="Nhập mật khẩu tạm…"
                  aria-invalid={Boolean(createFieldErrors.password)}
                  className={cn(
                    ds.field,
                    adminUi.input,
                    'pr-11',
                    createFieldErrors.password && fieldInvalidClass,
                  )}
                />
                <button
                  type="button"
                  aria-label={showCreatePassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                  aria-pressed={showCreatePassword}
                  onClick={() => setShowCreatePassword((visible) => !visible)}
                  className="absolute top-1/2 right-1.5 flex size-9 -translate-y-1/2 items-center justify-center rounded-lg text-[#1E3A5F] transition-colors hover:bg-[#E7F3FB] hover:text-[#1C4D8D] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#1C4D8D] motion-reduce:transition-none"
                >
                  {showCreatePassword ? (
                    <EyeOff className="size-4" aria-hidden="true" />
                  ) : (
                    <Eye className="size-4" aria-hidden="true" />
                  )}
                </button>
              </div>
              <FieldError message={createFieldErrors.password} />
            </div>
          </div>

          {createForm.role === 'student' ? (
            <div>
              <label htmlFor="create-user-student-code" className={adminUi.label}>
                Mã sinh viên (MSSV)
              </label>
              <input
                id="create-user-student-code"
                type="text"
                value={createForm.studentCode ?? ''}
                onChange={(event) => {
                  setCreateForm((prev) => ({ ...prev, studentCode: event.target.value }))
                  setCreateFieldErrors((prev) => ({ ...prev, studentCode: undefined }))
                }}
                placeholder="VD: SE180101"
                aria-invalid={Boolean(createFieldErrors.studentCode)}
                className={cn(
                  ds.field,
                  adminUi.input,
                  'mt-1.5 font-mono uppercase placeholder:font-sans placeholder:normal-case',
                  createFieldErrors.studentCode && fieldInvalidClass,
                )}
              />
              <p className={adminUi.helperText}>
                Định dạng 2 chữ cái + 6 chữ số. Username tự động sinh theo chuẩn FPT (VD: Nguyễn Quang Thành + SE184236 → ThanhNQSE184236).
              </p>
              <FieldError message={createFieldErrors.studentCode} />
            </div>
          ) : (
            <div>
              <label htmlFor="create-user-username" className={adminUi.label}>
                Tên đăng nhập (tùy chọn)
              </label>
              <input
                id="create-user-username"
                type="text"
                value={createForm.username ?? ''}
                onChange={(event) => {
                  setCreateForm((prev) => ({ ...prev, username: event.target.value }))
                  setCreateFieldErrors((prev) => ({ ...prev, username: undefined }))
                }}
                placeholder="vd: giangvien.se"
                aria-invalid={Boolean(createFieldErrors.username)}
                className={cn(
                  ds.field,
                  adminUi.input,
                  'mt-1.5 font-mono lowercase placeholder:font-sans placeholder:normal-case',
                  createFieldErrors.username && fieldInvalidClass,
                )}
              />
              <p className={adminUi.helperText}>
                3–32 ký tự (a-z, 0-9, ., _, -); bỏ trống nếu chỉ dùng email/Google.
              </p>
              <FieldError message={createFieldErrors.username} />
            </div>
          )}
        </form>
      </FormDialog>

      {/* Edit Profile FormDialog (R3) */}
      <FormDialog
        open={Boolean(editProfileUser)}
        onClose={() => {
          if (!isUpdatingProfile) setEditProfileUser(null)
        }}
        busy={isUpdatingProfile}
        variant="calm"
        icon={Pencil}
        title="Chỉnh sửa thông tin tài khoản"
        footer={
          <SubmitDialogFooter
            form="admin-edit-profile-form"
            onCancel={() => setEditProfileUser(null)}
            label="Lưu thay đổi"
            busyLabel="Đang lưu…"
            busy={isUpdatingProfile}
            icon={Pencil}
            variant="calm"
          />
        }
      >
        {editProfileUser ? (
          <form
            id="admin-edit-profile-form"
            noValidate
            onSubmit={handleUpdateProfile}
            className="space-y-3"
          >
            <div className={adminUi.infoBox}>
              <div className="flex flex-wrap items-center gap-2">
                <span className={getAdminRoleBadgeClass(editProfileUser.role)}>
                  {getAdminRoleShortLabel(editProfileUser.role)}
                </span>
                {normalizeAdminRoleValue(editProfileUser.role) === 'student' &&
                editProfileUser.username ? (
                  <span className="font-mono font-semibold text-[#0F2854]">
                    @{editProfileUser.username}
                  </span>
                ) : null}
              </div>
              <p className="mt-2">
                Thay đổi Email hoặc Tên đăng nhập sẽ tự động thu hồi mọi phiên đăng nhập đang hoạt động để đảm bảo an toàn.
              </p>
            </div>

            {editProfileProblem ? <AdminStateBanner problem={editProfileProblem} /> : null}

            <div>
              <label htmlFor="edit-user-email" className={adminUi.label}>
                Email đăng nhập
              </label>
              <input
                id="edit-user-email"
                type="email"
                value={editProfileForm.email}
                onChange={(event) => {
                  setEditProfileForm((prev) => ({ ...prev, email: event.target.value }))
                  setEditProfileFieldErrors((prev) => ({ ...prev, email: undefined }))
                }}
                placeholder="name@fpt.edu.vn"
                aria-invalid={Boolean(editProfileFieldErrors.email)}
                className={cn(
                  ds.field,
                  adminUi.input,
                  'mt-1.5',
                  editProfileFieldErrors.email && fieldInvalidClass,
                )}
              />
              <FieldError message={editProfileFieldErrors.email} />
            </div>

            <div>
              <label htmlFor="edit-user-fullname" className={adminUi.label}>
                Họ và tên
              </label>
              <input
                id="edit-user-fullname"
                type="text"
                value={editProfileForm.fullName}
                onChange={(event) => {
                  setEditProfileForm((prev) => ({ ...prev, fullName: event.target.value }))
                  setEditProfileFieldErrors((prev) => ({ ...prev, fullName: undefined }))
                }}
                placeholder="Nguyễn Văn A"
                aria-invalid={Boolean(editProfileFieldErrors.fullName)}
                className={cn(
                  ds.field,
                  adminUi.input,
                  'mt-1.5',
                  editProfileFieldErrors.fullName && fieldInvalidClass,
                )}
              />
              <FieldError message={editProfileFieldErrors.fullName} />
            </div>

            {normalizeAdminRoleValue(editProfileUser.role) === 'student' ? (
              <div>
                <label htmlFor="edit-user-student-code" className={adminUi.label}>
                  Mã sinh viên (MSSV)
                </label>
                <input
                  id="edit-user-student-code"
                  type="text"
                  value={editProfileForm.studentCode}
                  onChange={(event) => {
                    setEditProfileForm((prev) => ({ ...prev, studentCode: event.target.value }))
                    setEditProfileFieldErrors((prev) => ({ ...prev, studentCode: undefined }))
                  }}
                  placeholder="VD: SE180101"
                  aria-invalid={Boolean(editProfileFieldErrors.studentCode)}
                  className={cn(
                    ds.field,
                    adminUi.input,
                    'mt-1.5 font-mono uppercase placeholder:font-sans placeholder:normal-case',
                    editProfileFieldErrors.studentCode && fieldInvalidClass,
                  )}
                />
                <FieldError message={editProfileFieldErrors.studentCode} />
              </div>
            ) : (
              <div>
                <label htmlFor="edit-user-username" className={adminUi.label}>
                  Tên đăng nhập (tùy chọn)
                </label>
                <input
                  id="edit-user-username"
                  type="text"
                  value={editProfileForm.username}
                  onChange={(event) => {
                    setEditProfileForm((prev) => ({ ...prev, username: event.target.value }))
                    setEditProfileFieldErrors((prev) => ({ ...prev, username: undefined }))
                  }}
                  placeholder="vd: giangvien.se"
                  aria-invalid={Boolean(editProfileFieldErrors.username)}
                  className={cn(
                    ds.field,
                    adminUi.input,
                    'mt-1.5 font-mono lowercase placeholder:font-sans placeholder:normal-case',
                    editProfileFieldErrors.username && fieldInvalidClass,
                  )}
                />
                <p className={adminUi.helperText}>
                  3–32 ký tự (a-z, 0-9, ., _, -); xóa trống để gỡ tên đăng nhập.
                </p>
                <FieldError message={editProfileFieldErrors.username} />
              </div>
            )}
          </form>
        ) : null}
      </FormDialog>

      {/* Edit Role FormDialog */}
      <FormDialog
        open={Boolean(editRoleUser)}
        onClose={handleCloseEditRole}
        busy={isUpdatingRole}
        variant="calm"
        icon={ShieldCheck}
        title="Thay đổi vai trò tài khoản"
        size="sm"
        footer={
          <SubmitDialogFooter
            form="admin-edit-role-form"
            onCancel={handleCloseEditRole}
            label="Lưu vai trò"
            busyLabel="Đang lưu…"
            busy={isUpdatingRole}
            icon={ShieldCheck}
            variant="calm"
          />
        }
      >
        {editRoleUser ? (
          <form id="admin-edit-role-form" noValidate onSubmit={handleUpdateRole} className="space-y-3">
            <div className={adminUi.infoBox}>
              <p className="text-sm font-semibold text-[#0F2854]">{editRoleUser.fullName}</p>
              <p className="mt-0.5 text-[#1E3A5F]">{editRoleUser.email}</p>
              <p className="mt-2">
                Đổi vai trò sẽ tự động thu hồi mọi phiên đăng nhập cũ của người dùng.
              </p>
            </div>

            {editRoleUser.id === currentUser?.id ? (
              <div
                role="status"
                className="rounded-xl border border-amber-400 bg-amber-50 p-3 text-xs font-medium text-amber-900"
              >
                Lưu ý: Hệ thống không cho phép tự hạ quyền Quản trị viên của chính tài khoản đang đăng nhập.
              </div>
            ) : null}

            {roleDialogProblem ? <AdminStateBanner problem={roleDialogProblem} /> : null}

            <div>
              <label htmlFor="edit-user-role" className={adminUi.label}>
                Vai trò mới
              </label>
              <select
                id="edit-user-role"
                value={nextRole}
                onChange={(event) => {
                  const chosenRole = event.target.value
                  setNextRole(chosenRole)
                  setNextRoleStudentCodeError('')
                  if (chosenRole === 'student' && !nextRoleStudentCode.trim()) {
                    setNextRoleStudentCode(editRoleUser.studentCode ?? '')
                  }
                }}
                className={cn(adminUi.select, 'mt-1.5')}
              >
                {ADMIN_ROLE_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </div>

            {nextRole === 'student' ? (
              <div>
                <label htmlFor="edit-user-role-student-code" className={adminUi.label}>
                  Mã sinh viên (MSSV) *
                </label>
                <input
                  id="edit-user-role-student-code"
                  type="text"
                  value={nextRoleStudentCode}
                  maxLength={20}
                  placeholder="VD: SE180123"
                  aria-invalid={Boolean(nextRoleStudentCodeError)}
                  onChange={(event) => {
                    setNextRoleStudentCode(event.target.value)
                    if (nextRoleStudentCodeError) setNextRoleStudentCodeError('')
                  }}
                  className={cn(
                    ds.field,
                    adminUi.input,
                    'mt-1.5 font-mono uppercase',
                    nextRoleStudentCodeError && fieldInvalidClass,
                  )}
                />
                <FieldError message={nextRoleStudentCodeError} />
              </div>
            ) : null}
          </form>
        ) : null}
      </FormDialog>

      {/* Lock / Unlock ConfirmDialog */}
      {statusUser ? (
        <ConfirmDialog
          tone={statusUser.isActive ? 'danger' : 'info'}
          variant="calm"
          icon={statusUser.isActive ? Lock : Unlock}
          title={
            statusUser.isActive
              ? `Khóa tài khoản ${statusUser.email}?`
              : `Mở khóa tài khoản ${statusUser.email}?`
          }
          message={
            statusUser.isActive
              ? 'Khóa tài khoản sẽ thu hồi ngay các phiên đăng nhập hiện tại của người dùng.'
              : 'Tài khoản sẽ được phép đăng nhập trở lại với vai trò hiện hành.'
          }
          confirmLabel={statusUser.isActive ? 'Xác nhận khóa tài khoản' : 'Xác nhận mở khóa'}
          cancelLabel="Hủy"
          pending={isUpdatingStatus}
          onCancel={() => {
            if (!isUpdatingStatus) {
              setStatusUser(null)
              setStatusDialogProblem(null)
            }
          }}
          onConfirm={() => void handleConfirmToggleStatus()}
        >
          <div className="space-y-3">
            {statusUser.id === currentUser?.id && statusUser.isActive ? (
              <p className="rounded-xl border border-amber-400 bg-amber-50 p-2.5 text-xs font-medium text-amber-900">
                Lưu ý: Tài khoản Quản trị viên không thể tự khóa chính mình.
              </p>
            ) : null}
            {statusDialogProblem ? <AdminStateBanner problem={statusDialogProblem} /> : null}
            <div>
              <label htmlFor="status-reason" className={adminUi.label}>
                Lý do thay đổi trạng thái (tùy chọn)
              </label>
              <textarea
                id="status-reason"
                value={statusReason}
                onChange={(event) => setStatusReason(event.target.value)}
                placeholder="Ghi chú lưu nhật ký…"
                className={adminUi.textarea}
              />
            </div>
          </div>
        </ConfirmDialog>
      ) : null}

      {/* Reset Temporary Password FormDialog */}
      <FormDialog
        open={Boolean(resetPwdUser)}
        onClose={() => {
          if (!isResettingPwd) setResetPwdUser(null)
        }}
        busy={isResettingPwd}
        variant="calm"
        icon={KeyRound}
        title="Cấp lại mật khẩu tạm thời"
        size="sm"
        footer={
          <SubmitDialogFooter
            form="admin-reset-password-form"
            onCancel={() => setResetPwdUser(null)}
            label="Xác nhận cấp lại"
            busyLabel="Đang cấp lại…"
            busy={isResettingPwd}
            icon={KeyRound}
            variant="calm"
          />
        }
      >
        {resetPwdUser ? (
          <form id="admin-reset-password-form" noValidate onSubmit={handleResetPassword} className="space-y-3">
            <div className={adminUi.infoBox}>
              <p className="text-sm font-semibold text-[#0F2854]">{resetPwdUser.fullName}</p>
              <p className="mt-0.5 text-[#1E3A5F]">{resetPwdUser.email}</p>
              <p className="mt-2">
                Hệ thống sẽ yêu cầu <strong className="font-semibold text-[#0F2854]">đổi mật khẩu ở lần đăng nhập kế tiếp</strong> và thu hồi phiên đăng nhập cũ.
              </p>
            </div>

            {resetDialogProblem ? <AdminStateBanner problem={resetDialogProblem} /> : null}

            <div>
              <label htmlFor="reset-temp-pwd" className={adminUi.label}>
                Mật khẩu tạm thời mới (8–128 ký tự)
              </label>
              <div className="relative mt-1.5">
                <input
                  id="reset-temp-pwd"
                  type={showResetPassword ? 'text' : 'password'}
                  maxLength={128}
                  value={tempPassword}
                  onChange={(event) => {
                    setTempPassword(event.target.value)
                    setResetFieldErrors((prev) => ({ ...prev, temporaryPassword: undefined }))
                  }}
                  placeholder="Nhập mật khẩu tạm thời…"
                  aria-invalid={Boolean(resetFieldErrors.temporaryPassword)}
                  className={cn(
                    ds.field,
                    adminUi.input,
                    'pr-11',
                    resetFieldErrors.temporaryPassword && fieldInvalidClass,
                  )}
                />
                <button
                  type="button"
                  aria-label={showResetPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                  aria-pressed={showResetPassword}
                  onClick={() => setShowResetPassword((visible) => !visible)}
                  className="absolute top-1/2 right-1.5 flex size-9 -translate-y-1/2 items-center justify-center rounded-lg text-[#1E3A5F] transition-colors hover:bg-[#E7F3FB] hover:text-[#1C4D8D] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#1C4D8D] motion-reduce:transition-none"
                >
                  {showResetPassword ? (
                    <EyeOff className="size-4" aria-hidden="true" />
                  ) : (
                    <Eye className="size-4" aria-hidden="true" />
                  )}
                </button>
              </div>
              <FieldError message={resetFieldErrors.temporaryPassword} />
            </div>

            <div>
              <label htmlFor="reset-pwd-reason" className={adminUi.label}>
                Lý do cấp lại (tùy chọn, tối đa 500 ký tự)
              </label>
              <textarea
                id="reset-pwd-reason"
                value={resetReason}
                onChange={(event) => {
                  setResetReason(event.target.value)
                  setResetFieldErrors((prev) => ({ ...prev, reason: undefined }))
                }}
                placeholder="VD: Sinh viên quên mật khẩu đăng nhập trường cấp…"
                aria-invalid={Boolean(resetFieldErrors.reason)}
                className={cn(adminUi.textarea, resetFieldErrors.reason && fieldInvalidClass)}
              />
              <FieldError message={resetFieldErrors.reason} />
            </div>
          </form>
        ) : null}
      </FormDialog>
      <AdminImportUsersDialog
        open={showImportDialog}
        onClose={() => setShowImportDialog(false)}
        onImported={(createdCount, skippedCount) => {
          const msg = `Đã import ${createdCount} tài khoản mới từ Excel/CSV${skippedCount > 0 ? ` (bỏ qua ${skippedCount} dòng lỗi/trùng)` : ''}.`
          setStatusMessage(msg)
          if (page !== 1) {
            setParams({ page: 1 })
          } else {
            void loadUsers()
          }
        }}
      />
    </div>
  )
}
