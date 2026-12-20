import { useState } from 'react'
import { ConfirmDialog } from '@/design/ConfirmDialog'
import { useStudentNotifications } from '@/hooks/useStudentNotifications'
import { StudentNotificationDrawer } from '@/components/student/StudentNotificationDrawer'
import { toast } from '@/components/common/toastStore'
import { resolveNotificationRoute } from '@/utils/notificationDeepLink'
import { PortalHeader } from '@/components/layout/PortalChrome'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { canonicalRole } from '@/routes/routeAccess'
import {
  Activity,
  AlertTriangle,
  AudioLines,
  BarChart3,
  Bell,
  Mic2,
  TimerReset,
  BookOpenCheck,
  BookOpen,
  CalendarDays,
  FileCheck2,
  FilePenLine,
  FileText,
  ClipboardCheck,
  ClipboardList,
  LayoutDashboard,
  LogOut,
  Menu,
  ShieldAlert,
  SlidersHorizontal,
  TicketCheck,
  UserRound,
  UsersRound,
  type LucideIcon,
} from 'lucide-react'
import { useAuth } from '@/hooks/useAuth'
import { ROUTE_PATHS } from '@/routes/routePaths'
import universityTechLogo from '@/assets/university-tech-logo.png'

interface NavbarProps {
  onOpenSidebar?: () => void
  headerClassName?: string
}

const PAGE_META: Record<string, { label: string; icon: LucideIcon }> = {
  '/student/overview': { label: 'Tổng quan học tập', icon: LayoutDashboard },
  '/in-class-exam': { label: 'Làm kiểm tra', icon: ClipboardCheck },
  '/classes': { label: 'Lớp học của tôi', icon: UsersRound },
  '/practice': { label: 'Luyện tập vấn đáp', icon: Mic2 },
  '/practice/session': { label: 'Phiên luyện tập', icon: Mic2 },
  '/practice/live': { label: 'Trợ giảng AI Live', icon: AudioLines },
  '/mock-exam': { label: 'Thi thử tính giờ', icon: TimerReset },
  '/mock-exam/session': { label: 'Phiên thi thử', icon: TimerReset },
  '/exam': { label: 'Thi chính thức', icon: ClipboardCheck },

  '/dashboard': { label: 'Tổng quan', icon: LayoutDashboard },
  [ROUTE_PATHS.lecturer.dashboard]: { label: 'Tổng quan', icon: LayoutDashboard },
  '/lecturer/classes': { label: 'Quản lý lớp học', icon: UsersRound },
  [ROUTE_PATHS.lecturer.questionBank]: { label: 'Câu hỏi của tôi', icon: BookOpenCheck },
  [ROUTE_PATHS.lecturer.createQuestion]: { label: 'Câu hỏi của tôi', icon: BookOpenCheck },
  '/question-bank': { label: 'Câu hỏi của tôi', icon: BookOpenCheck },
  '/question-bank/create': { label: 'Câu hỏi của tôi', icon: BookOpenCheck },
  [ROUTE_PATHS.lecturer.audit]: { label: 'Hậu kiểm theo ca', icon: FileCheck2 },
  [ROUTE_PATHS.lecturer.appeals]: { label: 'Chấm phúc khảo', icon: FileCheck2 },
  [ROUTE_PATHS.departmentHead.dashboard]: { label: 'Tổng quan', icon: LayoutDashboard },
  [ROUTE_PATHS.departmentHead.questionReview]: { label: 'Yêu cầu duyệt', icon: BookOpenCheck },
  [ROUTE_PATHS.departmentHead.questionBank]: { label: 'Ngân hàng câu hỏi', icon: BookOpenCheck },
  [ROUTE_PATHS.departmentHead.appeals]: { label: 'Quản lý phúc khảo', icon: ClipboardCheck },
  [ROUTE_PATHS.departmentHead.courses]: { label: 'Quản lý môn học', icon: BookOpen },
  [ROUTE_PATHS.departmentHead.aiCalibration]: { label: 'Hiệu chuẩn điểm AI', icon: Activity },
  '/department-head/lecturer-assignments': { label: 'Phân công giảng viên', icon: UsersRound },
  '/department-head/clos': { label: 'Chuẩn đầu ra (CLO)', icon: BookOpenCheck },
  '/lecturer/exam-authoring': { label: 'Soạn đề thi', icon: FilePenLine },
  '/department-head/exam-structures': { label: 'Chuẩn bị đề', icon: ClipboardList },
  '/official-exams/manage': { label: 'Kỳ thi chính thức', icon: TicketCheck },
  '/appeals': { label: 'Phúc khảo', icon: ClipboardCheck },
  '/proctor': { label: 'Ca coi thi', icon: UsersRound },
  '/proctor/attendance': { label: 'Phòng thi', icon: UsersRound },
  '/dlq': { label: 'Bài chấm cần xử lý', icon: AlertTriangle },
  '/admin': { label: 'Tổng quan quản trị', icon: LayoutDashboard },
  [ROUTE_PATHS.admin.dashboard]: { label: 'Tổng quan quản trị', icon: LayoutDashboard },
  [ROUTE_PATHS.admin.users]: { label: 'Quản lý người dùng', icon: UsersRound },
  [ROUTE_PATHS.admin.semesters]: { label: 'Học kỳ & Môn mở', icon: CalendarDays },
  [ROUTE_PATHS.admin.courses]: { label: 'Môn học, CTĐT & CLO', icon: BookOpen },
  [ROUTE_PATHS.admin.configs]: { label: 'Cấu hình luyện tập', icon: SlidersHorizontal },
  [ROUTE_PATHS.admin.notifications]: { label: 'Thông báo hệ thống', icon: Bell },
  [ROUTE_PATHS.admin.auditLogs]: { label: 'Nhật ký kiểm toán', icon: FileText },
  [ROUTE_PATHS.admin.dlq]: { label: 'Bài chấm cần xử lý', icon: AlertTriangle },
  [ROUTE_PATHS.admin.aiCalibration]: { label: 'Hiệu chuẩn điểm AI', icon: Activity },
  '/profile': { label: 'Hồ sơ & Đổi mật khẩu', icon: UserRound },
}

function getInitials(fullName: string) {
  const words = fullName.trim().split(/\s+/).filter(Boolean)
  const alphaWords = words.filter((word) => !/^\d+$/.test(word))
  const source = alphaWords.length > 0 ? alphaWords : words
  return source
    .slice(-2)
    .map((word) => word.charAt(0).toLocaleUpperCase('vi-VN'))
    .join('')
}

export function Navbar({ onOpenSidebar, headerClassName }: NavbarProps) {
  const { user, logout } = useAuth()
  const location = useLocation()
  const navigate = useNavigate()
  const normalizedRole = user ? canonicalRole(user.role) : null
  const isStandaloneProctor = normalizedRole === 'Proctor' && !onOpenSidebar
  const isStudent = normalizedRole === 'Student'
  const hasNotifications = Boolean(user)
  const [isNotificationOpen, setIsNotificationOpen] = useState(false)
  const [isLogoutConfirmOpen, setIsLogoutConfirmOpen] = useState(false)
  const [isLoggingOut, setIsLoggingOut] = useState(false)
  const notifications = useStudentNotifications(
    hasNotifications && isNotificationOpen,
    hasNotifications,
    user?.id ?? null,
  )
  const page =
    (location.pathname === ROUTE_PATHS.lecturer.dashboard && location.hash === '#assigned-courses'
      ? { label: 'Môn được phân công', icon: BookOpen } : undefined) ??
    (location.pathname === ROUTE_PATHS.lecturer.questionBank && new URLSearchParams(location.search).get('view') === 'bank'
      ? PAGE_META[ROUTE_PATHS.departmentHead.questionBank] : undefined) ??
    (location.pathname === '/department-head/exam-structures' && ['bank', 'curation'].includes(new URLSearchParams(location.search).get('view') ?? '')
      ? { label: 'Ngân hàng đề', icon: BookOpen } : undefined) ??
    (location.pathname.startsWith(ROUTE_PATHS.lecturer.audit + '/') ? PAGE_META[ROUTE_PATHS.lecturer.audit] : undefined) ??
    PAGE_META[location.pathname] ??
    (location.pathname.startsWith('/lecturer/exam-authoring/')
      ? PAGE_META['/lecturer/exam-authoring']
      : undefined) ??
    ((location.pathname.startsWith(`${ROUTE_PATHS.lecturer.appeals}/`) ||
      location.pathname.startsWith(`${ROUTE_PATHS.lecturer.audit}/`))
      ? PAGE_META[ROUTE_PATHS.lecturer.appeals]
      : undefined) ??
    ((location.pathname.startsWith('/lecturer/classes/') ||
      location.pathname.startsWith('/in-class-shifts/')) &&
    location.pathname.endsWith('/results')
      ? { label: 'Kết quả ca kiểm tra', icon: BarChart3 }
      : undefined) ??
    (normalizedRole === 'DepartmentHead'
      ? Object.entries(PAGE_META)
        .filter(([path]) => path.startsWith('/department-head/') && location.pathname.startsWith(`${path}/`))
        .sort(([left], [right]) => right.length - left.length)[0]?.[1]
      : undefined) ??
    (location.pathname.startsWith('/admin')
      ? { label: 'Cổng quản trị', icon: ShieldAlert }
      : undefined) ??
    (isStudent ? { label: location.pathname.startsWith('/classes/') ? 'Chi tiết lớp học' : 'Cổng sinh viên', icon: isStudent && location.pathname.startsWith('/classes/') ? UsersRound : LayoutDashboard } : null) ??
    (location.pathname.startsWith('/lecturer/classes') || location.pathname.startsWith('/in-class-shifts')
      ? { label: 'Quản lý lớp học', icon: UsersRound }
      : normalizedRole === 'Admin'
        ? { label: 'Cổng quản trị', icon: ShieldAlert }
        : normalizedRole === 'DepartmentHead'
          ? { label: 'Cổng Trưởng BM', icon: LayoutDashboard }
          : normalizedRole === 'ExaminationOfficer'
            ? { label: 'Cổng Khảo thí', icon: TicketCheck }
            : normalizedRole === 'Proctor'
              ? { label: 'Cổng Giám thị', icon: ClipboardCheck }
              : { label: 'Cổng giảng viên', icon: LayoutDashboard })
  const PageIcon = page.icon
  const roleLabel =
    normalizedRole === 'Student' ? 'Sinh viên' : normalizedRole === 'Admin'
      ? 'Quản trị viên'
      : normalizedRole === 'DepartmentHead'
        ? 'Trưởng Bộ môn'
        : normalizedRole === 'ExaminationOfficer'
          ? 'Cán bộ Khảo thí'
          : normalizedRole === 'Proctor'
            ? 'Giám thị'
            : 'Giảng viên'
  const roleInitialsFallback =
    normalizedRole === 'Admin'
      ? 'QT'
      : normalizedRole === 'Student'
        ? 'SV'
        : normalizedRole === 'DepartmentHead'
          ? 'TB'
          : normalizedRole === 'ExaminationOfficer'
            ? 'KT'
            : normalizedRole === 'Proctor'
              ? 'GT'
              : 'GV'

  const handleConfirmLogout = () => {
    setIsLoggingOut(true)
    void logout().finally(() => {
      setIsLoggingOut(false)
      setIsLogoutConfirmOpen(false)
      navigate('/login', { replace: true })
    })
  }

  const handleNotificationSelect = async (notification: (typeof notifications.items)[number]) => {
    try {
      await notifications.markRead(notification)
    } catch {
      toast.warning('Không thể đánh dấu thông báo đã đọc, hệ thống vẫn chuyển tới mục liên quan.')
    }

    setIsNotificationOpen(false)
    const route = resolveNotificationRoute(notification, normalizedRole)
    if (route) navigate(route)
  }

  return (
    <PortalHeader
      alignWithContent={isStandaloneProctor}
      headerClassName={headerClassName}
      overlays={(
      <>
        {hasNotifications && (
          <div id="student-notification-drawer">
            <StudentNotificationDrawer
              open={isNotificationOpen}
              onClose={() => setIsNotificationOpen(false)}
              notifications={notifications.items}
              unreadCount={notifications.unreadCount}
              isLoading={notifications.isLoading}
              isLoadingMore={notifications.isLoadingMore}
              error={notifications.error}
              hasMore={notifications.hasMore}
              portalLabel={`Cổng ${roleLabel}`}
              hasTargetRoute={(notification) =>
                resolveNotificationRoute(notification, normalizedRole) !== null
              }
              onMarkRead={(notification) => {
                void notifications.markRead(notification).catch(() => {
                  toast.error('Không thể đánh dấu thông báo đã đọc.')
                })
              }}
              onRetry={() => void notifications.refresh()}
              onLoadMore={() => void notifications.loadMore()}
              onMarkAllRead={() => {
                void notifications.markAllRead().catch(() => {
                  toast.error('Không thể đánh dấu tất cả thông báo đã đọc.')
                })
              }}
              onSelect={(notification) => void handleNotificationSelect(notification)}
            />
          </div>
        )}
        {isLogoutConfirmOpen && (
          <ConfirmDialog
            variant="calm"
            tone="danger"
            icon={LogOut}
            eyebrow="Phiên đăng nhập"
            title="Đăng xuất khỏi hệ thống?"
            message="Phiên làm việc hiện tại sẽ kết thúc và bạn sẽ được chuyển về màn hình đăng nhập."
            confirmLabel="Đăng xuất"
            cancelLabel="Ở lại"
            pending={isLoggingOut}
            onConfirm={handleConfirmLogout}
            onCancel={() => setIsLogoutConfirmOpen(false)}
          />
        )}
      </>
    )}>

        {isStandaloneProctor ? (
          <Link
            to={ROUTE_PATHS.proctor.shifts}
            className="flex min-w-0 w-fit items-center gap-2 rounded-lg transition-colors hover:bg-[#E7F3FB] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D] sm:gap-3"
          >
            <img src={universityTechLogo} alt="" className="size-9 shrink-0 object-contain sm:size-11" />
            <span className="min-w-0">
              <span className="block truncate text-sm leading-tight font-bold text-[#0F2854] sm:text-base">
                OralExam AI
              </span>
              <span className="block truncate text-xs font-semibold text-[#1C4D8D]">
                Cổng giám thị
              </span>
            </span>
          </Link>
        ) : (
          <div className="flex min-w-0 flex-1 items-center gap-2 sm:gap-3">
            {onOpenSidebar && (
              <button
                type="button"
                onClick={onOpenSidebar}
                className="flex size-11 shrink-0 items-center justify-center rounded-xl border border-[#1C4D8D] bg-[#BDE8F5] text-[#0F2854] transition-colors duration-150 hover:bg-[#4988C4]/20 focus-visible:outline-2 focus-visible:outline-[#1C4D8D] motion-reduce:transition-none md:hidden"
                aria-label="Mở menu điều hướng"
              >
                <Menu className="size-5" strokeWidth={1.9} aria-hidden="true" />
              </button>
            )}

            <span className="hidden size-11 shrink-0 items-center justify-center rounded-xl bg-[#1C4D8D] text-white shadow-[0_8px_16px_rgba(28,77,141,0.28)] sm:flex">
              <PageIcon className="size-5" aria-hidden="true" />
            </span>

            <div className="min-w-0 flex-1">
              <p className="hidden truncate text-xs font-bold tracking-[0.12em] text-[#1C4D8D] uppercase sm:block">
                {isStudent ? 'Cổng sinh viên' : `Cổng ${roleLabel}`}
              </p>
              <h1 className="truncate text-sm leading-tight font-bold tracking-[-0.02em] text-[#0F2854] sm:text-lg sm:tracking-[-0.03em]">
                {page.label}
              </h1>
            </div>
          </div>
        )}

        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          {hasNotifications && (
          <button
            type="button"
            onClick={() => setIsNotificationOpen(true)}
            className="relative flex size-11 shrink-0 items-center justify-center rounded-xl border border-[#4988C4] bg-white text-[#1C4D8D] transition-colors duration-150 hover:bg-[#F4FBFD] focus-visible:outline-2 focus-visible:outline-[#1C4D8D] motion-reduce:transition-none"
            aria-label="Thông báo"
            aria-expanded={isNotificationOpen}
            aria-controls="student-notification-drawer"
          >
            <Bell className="size-[17px]" strokeWidth={1.9} />
            {notifications.unreadCount > 0 ? (
              <span className="absolute -top-1 -right-1 flex min-h-4 min-w-4 items-center justify-center rounded-full bg-[#be123c] px-1 text-[9px] leading-none font-bold text-white tabular-nums ring-2 ring-white">
                {notifications.unreadCount > 99 ? '99+' : notifications.unreadCount}
              </span>
            ) : null}
          </button>
          )}
          {normalizedRole === 'Proctor' ? (
            <div className="hidden max-w-52 min-w-0 items-center gap-2 border-l border-[#CBD8E6] pl-3 sm:flex">
              <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-full bg-[#E7F3FC] text-xs font-bold text-[#1C4D8D]">
                {getInitials(user?.fullName ?? '') || roleInitialsFallback}
              </span>
              <div className="min-w-0">
                <p className="truncate text-xs font-bold text-[#0F2854]">{user?.fullName ?? roleLabel}</p>
                <p className="text-xs text-[#1E3A5F]">{roleLabel}</p>
              </div>
            </div>
          ) : (
            <Link
              to="/profile"
              className="flex size-11 shrink-0 items-center justify-center gap-2 rounded-full border border-[#4988C4] bg-white p-0.5 text-left transition-colors duration-150 hover:bg-[#F4FBFD] focus-visible:outline-2 focus-visible:outline-[#1C4D8D] motion-reduce:transition-none sm:size-auto sm:min-h-11 sm:py-1 sm:pr-1 sm:pl-3"
              aria-label="Hồ sơ & Đổi mật khẩu"
              title="Hồ sơ & Đổi mật khẩu"
            >
              <div className="hidden text-right sm:block">
                <p className="max-w-[180px] truncate text-xs font-bold text-[#0F2854]">
                  {user?.fullName ?? roleLabel}
                </p>
                <p className="max-w-[180px] truncate text-xs font-medium text-[#1C4D8D]">
                  {isStudent
                    ? user?.studentCode || 'Hồ sơ & Đổi mật khẩu'
                    : user?.email ?? roleLabel}
                </p>
              </div>
              <div className="flex size-9 shrink-0 items-center justify-center rounded-full bg-[#0F2854] text-xs font-bold text-white">
                {getInitials(user?.fullName ?? roleLabel) || roleInitialsFallback}
              </div>
            </Link>
          )}


          <button
            type="button"
            onClick={() => setIsLogoutConfirmOpen(true)}
            className="flex size-11 shrink-0 items-center justify-center rounded-xl border border-rose-600 bg-[#fdecec] text-[#9f1239] transition-colors duration-150 hover:border-rose-700 hover:bg-[#f8d5d8] focus-visible:outline-2 focus-visible:outline-[#9f1239] motion-reduce:transition-none"
            aria-label="Đăng xuất"
            title="Đăng xuất"
          >
            <LogOut className="size-4" strokeWidth={1.9} aria-hidden="true" />
          </button>
        </div>
    </PortalHeader>
  )
}

export { Navbar as Header }
