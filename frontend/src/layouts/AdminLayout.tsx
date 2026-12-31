import { PageRefreshAction } from '@/components/common/PageRefresh'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import {
  Activity,
  AlertTriangle,
  Bell,
  BookOpen,
  CalendarDays,
  ChevronLeft,
  FileText,
  LayoutDashboard,
  LogOut,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  ShieldAlert,
  SlidersHorizontal,
  UserRound,
  UsersRound,
  X,
  type LucideIcon,
} from 'lucide-react'
import universityTechLogo from '@/assets/university-tech-logo.png'
import { toast } from '@/components/common/toastStore'
import {
  PortalHeader,
  PortalSidebar,
  PortalSidebarBrand,
  PortalSidebarFooter,
} from '@/components/layout/PortalChrome'
import { StudentNotificationDrawer } from '@/components/student/StudentNotificationDrawer'
import { ConfirmDialog } from '@/design/ConfirmDialog'
import { DialogScope } from '@/design/DialogContext'
import { lockBodyScroll, resetBodyScrollLock } from '@/design/bodyScrollLock'
import { useAuth } from '@/hooks/useAuth'
import { useStudentNotifications } from '@/hooks/useStudentNotifications'
import { cn } from '@/lib/utils'
import { canonicalRole } from '@/routes/routeAccess'
import { ROUTE_PATHS } from '@/routes/routePaths'
import { resolveNotificationRoute } from '@/utils/notificationDeepLink'
import {
  CommandPaletteTrigger,
  PortalCommandPalette,
  type CommandPaletteItem,
} from '@/components/examination-officer/PortalCommandPalette'
import {
  useAdminSidebarBadges,
  type AdminSidebarBadges,
} from '@/components/examination-officer/usePortalSidebarBadges'
import { useGlidingPill } from '@/components/examination-officer/useGlidingPill'

const SIDEBAR_COLLAPSED_STORAGE_KEY = 'oes:sidebar-collapsed'

function readSidebarCollapsedPreference(): boolean {
  if (typeof window === 'undefined') return false
  try {
    return window.localStorage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY) === '1'
  } catch {
    return false
  }
}

interface AdminNavItem {
  label: string
  path: string
  icon: LucideIcon
  end?: boolean
}

interface AdminNavGroup {
  id: string
  label: string
  items: readonly AdminNavItem[]
}

const ADMIN_NAV_GROUPS: readonly AdminNavGroup[] = [
  {
    id: 'monitoring-accounts',
    label: 'Giám sát & Tài khoản',
    items: [
      { label: 'Tổng quan', path: ROUTE_PATHS.admin.dashboard, icon: LayoutDashboard, end: true },
      { label: 'Hiệu chuẩn điểm AI', path: ROUTE_PATHS.admin.aiCalibration, icon: Activity },
      { label: 'Người dùng', path: ROUTE_PATHS.admin.users, icon: UsersRound },
    ],
  },
  {
    id: 'academic',
    label: 'Học thuật',
    items: [
      { label: 'Học kỳ', path: ROUTE_PATHS.admin.semesters, icon: CalendarDays },
      { label: 'Môn học & CLO', path: ROUTE_PATHS.admin.courses, icon: BookOpen },
    ],
  },
  {
    id: 'system-incidents',
    label: 'Hệ thống & Sự cố',
    items: [
      { label: 'Cấu hình luyện tập', path: ROUTE_PATHS.admin.configs, icon: SlidersHorizontal },
      { label: 'Thông báo hệ thống', path: ROUTE_PATHS.admin.notifications, icon: Bell },
      { label: 'Nhật ký kiểm toán', path: ROUTE_PATHS.admin.auditLogs, icon: FileText },
      { label: 'Bài chấm cần xử lý', path: ROUTE_PATHS.admin.dlq, icon: AlertTriangle },
    ],
  },
  {
    id: 'account',
    label: 'Tài khoản',
    items: [
      { label: 'Hồ sơ & Đổi mật khẩu', path: '/profile', icon: UserRound, end: true },
    ],
  },
]

const DEFAULT_ADMIN_PAGE: { prefix: string; label: string; icon: LucideIcon } = {
  prefix: '/admin',
  label: 'Cổng Quản trị',
  icon: ShieldAlert,
}

const ADMIN_PAGE_LABELS: ReadonlyArray<{ prefix: string; label: string; icon: LucideIcon }> = [
  { prefix: ROUTE_PATHS.admin.dashboard, label: 'Tổng quan quản trị', icon: LayoutDashboard },
  { prefix: ROUTE_PATHS.admin.aiCalibration, label: 'Hiệu chuẩn điểm AI', icon: Activity },
  { prefix: ROUTE_PATHS.admin.users, label: 'Quản lý người dùng', icon: UsersRound },
  { prefix: ROUTE_PATHS.admin.semesters, label: 'Học kỳ & Môn mở', icon: CalendarDays },
  { prefix: ROUTE_PATHS.admin.courses, label: 'Môn học, CTĐT & CLO', icon: BookOpen },
  { prefix: ROUTE_PATHS.admin.configs, label: 'Cấu hình luyện tập', icon: SlidersHorizontal },
  { prefix: ROUTE_PATHS.admin.notifications, label: 'Thông báo hệ thống', icon: Bell },
  { prefix: ROUTE_PATHS.admin.auditLogs, label: 'Nhật ký kiểm toán', icon: FileText },
  { prefix: ROUTE_PATHS.admin.dlq, label: 'Bài chấm cần xử lý', icon: AlertTriangle },
  { prefix: '/profile', label: 'Hồ sơ & Đổi mật khẩu', icon: UserRound },
]

function resolveAdminPage(pathname: string) {
  return ADMIN_PAGE_LABELS.find((item) => pathname.startsWith(item.prefix)) ?? DEFAULT_ADMIN_PAGE
}

function AdminNavbar({
  onOpenSidebar,
  onOpenPalette,
}: {
  onOpenSidebar: () => void
  onOpenPalette: () => void
}) {
  const { user, logout } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const [isNotificationOpen, setIsNotificationOpen] = useState(false)
  const [isLogoutConfirmOpen, setIsLogoutConfirmOpen] = useState(false)
  const [isLoggingOut, setIsLoggingOut] = useState(false)
  const logoutPendingRef = useRef(false)
  const hasNotifications = Boolean(user)
  const notifications = useStudentNotifications(
    hasNotifications && isNotificationOpen,
    hasNotifications,
    user?.id ?? null,
  )
  const page = resolveAdminPage(location.pathname)
  const initials = (user?.fullName ?? 'Quản trị')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(-2)
    .map((word) => word.charAt(0).toLocaleUpperCase('vi-VN'))
    .join('')

  const handleConfirmLogout = () => {
    if (logoutPendingRef.current) return
    logoutPendingRef.current = true
    setIsLoggingOut(true)
    void logout()
      .catch(() => undefined)
      .finally(() => {
        logoutPendingRef.current = false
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
    const route = resolveNotificationRoute(notification, 'Admin')
    if (route) navigate(route)
  }

  const PageIcon = page.icon

  return (
    <PortalHeader
      alignWithContent
      overlays={
        <>
          {hasNotifications && (
            <div id="admin-notification-drawer">
              <StudentNotificationDrawer
                open={isNotificationOpen}
                onClose={() => setIsNotificationOpen(false)}
                notifications={notifications.items}
                unreadCount={notifications.unreadCount}
                isLoading={notifications.isLoading}
                isLoadingMore={notifications.isLoadingMore}
                error={notifications.error}
                hasMore={notifications.hasMore}
                portalLabel="Cổng Quản trị"
                hasTargetRoute={(notification) =>
                  resolveNotificationRoute(notification, 'Admin') !== null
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
              onCancel={() => {
                if (!isLoggingOut) setIsLogoutConfirmOpen(false)
              }}
            />
          )}
        </>
      }
    >
      <div className="flex min-w-0 flex-1 items-center gap-2.5 sm:gap-3">
        <button
          type="button"
          onClick={onOpenSidebar}
          className="flex size-11 shrink-0 items-center justify-center rounded-xl border border-[#4988C4] bg-[#E7F3FB] text-[#0F2854] transition-colors duration-150 hover:border-[#1C4D8D] hover:bg-[#D7F1F8] focus-visible:outline-2 focus-visible:outline-[#1C4D8D] motion-reduce:transition-none md:hidden"
          aria-label="Mở menu Quản trị"
        >
          <Menu className="size-5" aria-hidden="true" />
        </button>
        <div key={page.label} className="flex min-w-0 flex-1 items-center gap-3">
          <span className="hidden size-10 shrink-0 items-center justify-center rounded-xl bg-[#1C4D8D] text-white shadow-[0_6px_14px_rgba(28,77,141,0.22)] sm:flex">
            <PageIcon className="size-5" strokeWidth={1.9} aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <p className="hidden text-xs font-bold tracking-[0.08em] uppercase text-[#1C4D8D] sm:block">
              Cổng Quản trị
            </p>
            <h1 className="truncate text-sm font-bold tracking-[-0.02em] text-[#0F2854] sm:text-lg">
              {page.label}
            </h1>
          </div>
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
        <PageRefreshAction />
        <CommandPaletteTrigger
          onClick={onOpenPalette}
          label="Tìm nhanh phân hệ Quản trị"
        />
        {hasNotifications && (
          <button
            type="button"
            onClick={() => setIsNotificationOpen(true)}
            className="relative flex size-11 shrink-0 items-center justify-center rounded-xl border border-[#9EB7D2] bg-white text-[#1C4D8D] transition-colors duration-150 hover:border-[#1C4D8D] hover:bg-[#E7F3FB] focus-visible:outline-2 focus-visible:outline-[#1C4D8D] motion-reduce:transition-none"
            aria-label="Thông báo"
            aria-expanded={isNotificationOpen}
            aria-controls="admin-notification-drawer"
          >
            <Bell className="size-[17px]" strokeWidth={1.9} />
            {notifications.unreadCount > 0 ? (
              <span className="absolute -top-1 -right-1 flex min-h-4.5 min-w-4.5 items-center justify-center rounded-full bg-[#B8344B] px-1 text-[11px] leading-none font-bold text-white tabular-nums ring-2 ring-white">
                {notifications.unreadCount > 99 ? '99+' : notifications.unreadCount}
              </span>
            ) : null}
          </button>
        )}
        <Link
          to="/profile"
          aria-label="Mở hồ sơ tài khoản"
          title={`${user?.fullName ?? 'Quản trị viên'} (${user?.email || 'Quản trị viên'})`}
          className="flex size-11 shrink-0 items-center justify-center gap-2.5 rounded-full border border-[#9EB7D2] bg-white p-0.5 text-left transition-colors duration-150 hover:border-[#1C4D8D] hover:bg-[#E7F3FB] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D] motion-reduce:transition-none sm:size-auto sm:min-h-11 sm:py-1 sm:pr-1 sm:pl-3"
        >
          <div className="hidden text-right sm:block">
            <p className="max-w-[168px] truncate text-xs font-bold text-[#0F2854]">
              {user?.fullName ?? 'Quản trị viên'}
            </p>
            <p className="max-w-[168px] truncate text-xs font-medium text-[#1C4D8D]">
              {user?.email || 'Quản trị viên'}
            </p>
          </div>
          <div className="flex size-9 shrink-0 items-center justify-center rounded-full bg-[#1C4D8D] text-xs font-bold text-white">
            {initials || 'QT'}
          </div>
        </Link>
        <button
          type="button"
          onClick={() => setIsLogoutConfirmOpen(true)}
          className="flex size-11 shrink-0 items-center justify-center rounded-xl border border-rose-500/75 bg-[#FDECEC] text-[#9F1239] transition-[border-color,background-color,color,transform] duration-150 hover:border-rose-700 hover:bg-[#F8D5D8] active:scale-[0.96] focus-visible:outline-2 focus-visible:outline-rose-600 motion-reduce:transform-none motion-reduce:transition-none"
          aria-label="Đăng xuất"
          title="Đăng xuất"
        >
          <LogOut className="size-4" strokeWidth={1.9} aria-hidden="true" />
        </button>
      </div>
    </PortalHeader>
  )
}

function renderAdminNavBadge(
  path: string,
  badges: AdminSidebarBadges,
  isActive: boolean,
  collapsed: boolean,
) {
  if (path === ROUTE_PATHS.admin.courses && badges.unassignedCourses > 0) {
    return (
      <span
        title={`${badges.unassignedCourses} môn học chưa phân công Trưởng bộ môn`}
        className={cn(
          'ml-auto inline-flex min-w-5 items-center justify-center rounded-full px-1.5 py-0.5 text-[11px] leading-none font-bold tabular-nums',
          isActive
            ? 'bg-white/22 text-white'
            : 'border border-amber-500/80 bg-amber-50 text-amber-800',
          collapsed && 'md:hidden',
        )}
      >
        {badges.unassignedCourses > 99 ? '99+' : badges.unassignedCourses}
      </span>
    )
  }

  if (path === ROUTE_PATHS.admin.dlq && badges.dlq > 0) {
    return (
      <>
        <span
          className={cn(
            'ml-auto inline-flex min-w-5 items-center justify-center rounded-full bg-[#C8233F] px-1.5 py-0.5 text-[11px] leading-none font-bold text-white tabular-nums shadow-[0_2px_6px_rgba(200,35,63,0.35)]',
            collapsed && 'md:hidden',
          )}
        >
          {badges.dlq > 99 ? '99+' : badges.dlq}
        </span>
        {collapsed ? (
          <span
            aria-hidden="true"
            className="hidden size-2 rounded-full bg-[#F43F5E] ring-2 ring-[#D7F1F8] md:absolute md:top-2 md:right-2 md:block"
          />
        ) : null}
      </>
    )
  }

  return null
}

function AdminSidebar({
  collapsed,
  mobileOpen,
  isDesktop,
  badges,
  onCollapse,
  onMobileClose,
}: {
  collapsed: boolean
  mobileOpen: boolean
  isDesktop: boolean
  badges: AdminSidebarBadges
  onCollapse: () => void
  onMobileClose: () => void
}) {
  const { user, hasRole } = useAuth()
  const location = useLocation()
  const navRef = useRef<HTMLElement | null>(null)
  const isAdmin =
    typeof hasRole === 'function' ? hasRole(['Admin']) : canonicalRole(user?.role) === 'Admin'

  useEffect(() => {
    if (!mobileOpen) return
    const unlock = lockBodyScroll()
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onMobileClose()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => {
      unlock()
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [mobileOpen, onMobileClose])

  const isSidebarHidden = !isDesktop && !mobileOpen
  const activeNavKey = `${location.pathname}|${collapsed ? '1' : '0'}|${badges.unassignedCourses}-${badges.dlq}`
  const {
    activePillRef,
    hoverPillRef,
    handleItemPointerEnter,
    handleContainerPointerLeave,
  } = useGlidingPill({
    containerRef: navRef,
    activeKey: activeNavKey,
    activeSelector: 'a[aria-current="page"]',
    disabled: !isAdmin || isSidebarHidden,
    activeDurationMs: 280,
    hoverDurationMs: 200,
  })

  return (
    <>
      <button
        type="button"
        aria-label="Đóng menu Quản trị"
        aria-hidden={!mobileOpen}
        tabIndex={mobileOpen ? 0 : -1}
        disabled={!mobileOpen}
        className={cn(
          'fixed inset-0 z-40 bg-[#0F2854]/55 backdrop-blur-[2px] transition-opacity motion-reduce:transition-none md:hidden',
          mobileOpen ? 'pointer-events-auto opacity-100' : 'pointer-events-none opacity-0',
        )}
        onClick={onMobileClose}
      />
      <PortalSidebar
        aria-label="Điều hướng Quản trị viên"
        aria-hidden={isSidebarHidden || undefined}
        inert={isSidebarHidden || undefined}
        className={cn(
          'transition-transform duration-200 ease-out motion-reduce:transition-none',
          collapsed ? 'md:w-20' : 'md:w-64',
          mobileOpen ? 'translate-x-0' : '-translate-x-full',
        )}
      >
        <PortalSidebarBrand>
          <div className="flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-[#4988C4] bg-white p-0.5">
            <img
              src={universityTechLogo}
              alt="Logo Trường Đại học"
              className="size-full object-contain"
              draggable={false}
            />
          </div>
          <div className={cn('min-w-0', collapsed && 'md:hidden')}>
            <p className="text-[11px] font-bold tracking-[0.06em] uppercase text-[#1C4D8D]">
              Cổng Quản trị
            </p>
            <p className="truncate text-[15px] font-bold tracking-[-0.02em] text-[#0F2854]">
              OralExam AI
            </p>
          </div>
          <button
            type="button"
            onClick={onMobileClose}
            className="ml-auto flex size-11 shrink-0 items-center justify-center rounded-xl text-[#1C4D8D] transition-colors duration-150 hover:bg-white/65 hover:text-[#0F2854] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D] motion-reduce:transition-none md:hidden"
            aria-label="Đóng menu"
          >
            <X className="size-5" aria-hidden="true" />
          </button>
        </PortalSidebarBrand>

        <div className="flex-1 overflow-y-auto overscroll-contain px-3 py-5">
          <nav
            ref={navRef}
            onPointerLeave={handleContainerPointerLeave}
            className="group/glide relative space-y-5"
            aria-label="Các phân hệ Quản trị"
          >
            <span
              ref={hoverPillRef}
              aria-hidden="true"
              style={{ opacity: 0, transformOrigin: '0 0' }}
              className="pointer-events-none absolute top-0 left-0 z-0 rounded-xl bg-white/75 ring-1 ring-[#4988C4]/35 transition-opacity duration-150 ease-out will-change-transform motion-reduce:transition-none"
            />
            <span
              ref={activePillRef}
              aria-hidden="true"
              style={{ opacity: 0, transformOrigin: '0 0' }}
              className="pointer-events-none absolute top-0 left-0 z-[1] rounded-xl bg-[#1C4D8D] shadow-[0_8px_16px_rgba(28,77,141,0.22)] transition-opacity duration-150 ease-out will-change-transform motion-reduce:transition-none"
            />
            {isAdmin
              ? ADMIN_NAV_GROUPS.map((group, groupIndex) => (
                  <div key={group.id} className="space-y-1">
                    {groupIndex > 0 ? (
                      <div
                        aria-hidden="true"
                        className={cn(
                          'hidden border-t border-[#4988C4]/40',
                          collapsed && 'md:my-2 md:block',
                        )}
                      />
                    ) : null}
                    <p
                      className={cn(
                        'px-2.5 pb-1 text-[11px] font-bold tracking-[0.06em] uppercase text-[#1C4D8D]',
                        collapsed && 'md:hidden',
                      )}
                    >
                      {group.label}
                    </p>
                    {group.items.map(({ label, path, icon: Icon, end }) => (
                      <NavLink
                        key={path}
                        to={path}
                        end={end}
                        onClick={onMobileClose}
                        onPointerEnter={handleItemPointerEnter}
                        title={collapsed ? label : undefined}
                        className={({ isActive }) =>
                          cn(
                            'group relative z-10 flex min-h-11 items-center gap-2.5 overflow-hidden rounded-xl px-2.5 text-[13.5px] font-semibold transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D] motion-reduce:transition-none',
                            isActive
                              ? 'bg-[#1C4D8D] text-white shadow-[0_8px_16px_rgba(28,77,141,0.22)] group-data-[gliding-ready=true]/glide:bg-transparent group-data-[gliding-ready=true]/glide:shadow-none'
                              : 'text-[#133A6D] hover:bg-white/75 hover:text-[#0F2854] group-data-[gliding-ready=true]/glide:hover:bg-transparent',
                            collapsed && 'md:justify-center md:px-0',
                          )
                        }
                      >
                        {({ isActive }) => (
                          <>
                            <Icon
                              className={cn(
                                'size-4 shrink-0 transition-colors duration-150',
                                isActive
                                  ? 'text-white'
                                  : 'text-[#1C4D8D] group-hover:text-[#0F2854]',
                              )}
                              strokeWidth={isActive ? 2.1 : 1.85}
                              aria-hidden="true"
                            />
                            <span className={cn('min-w-0 flex-1 truncate', collapsed && 'md:hidden')}>
                              {label}
                            </span>
                            {renderAdminNavBadge(path, badges, isActive, collapsed)}
                          </>
                        )}
                      </NavLink>
                    ))}
                  </div>
                ))
              : null}
          </nav>
        </div>

        <PortalSidebarFooter>
          <button
            type="button"
            onClick={onCollapse}
            className={cn(
              'hidden min-h-10 w-full items-center justify-center gap-2 rounded-xl border-[1.5px] border-[#4988C4] bg-white/80 text-xs font-semibold text-[#0F2854] transition-colors duration-150 hover:border-[#1C4D8D] hover:bg-white hover:text-[#0F2854] focus-visible:outline-2 focus-visible:outline-[#1C4D8D] motion-reduce:transition-none md:flex',
              !collapsed && 'justify-between px-3',
            )}
            aria-label={collapsed ? 'Mở rộng thanh điều hướng' : 'Thu gọn thanh điều hướng'}
            aria-expanded={!collapsed}
          >
            {collapsed ? (
              <PanelLeftOpen className="size-4" aria-hidden="true" />
            ) : (
              <>
                <span className="flex items-center gap-2">
                  <PanelLeftClose className="size-4" aria-hidden="true" />
                  Thu gọn
                </span>
                <ChevronLeft className="size-3.5" aria-hidden="true" />
              </>
            )}
          </button>
        </PortalSidebarFooter>
      </PortalSidebar>
    </>
  )
}

export function AdminLayout({ children }: { children?: ReactNode }) {
  const location = useLocation()
  const { user, hasRole } = useAuth()
  const isAdmin =
    typeof hasRole === 'function' ? hasRole(['Admin']) : canonicalRole(user?.role) === 'Admin'
  const [collapsed, setCollapsed] = useState<boolean>(readSidebarCollapsedPreference)
  const [mobileOpen, setMobileOpen] = useState(false)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const badges = useAdminSidebarBadges(isAdmin, location.pathname)
  const [isDesktop, setIsDesktop] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(min-width: 768px)').matches
      : typeof window !== 'undefined'
        ? window.innerWidth >= 768
        : true,
  )

  useEffect(() => {
    resetBodyScrollLock()
  }, [])

  useEffect(() => {
    if (typeof window === 'undefined') return
    try {
      window.localStorage.setItem(SIDEBAR_COLLAPSED_STORAGE_KEY, collapsed ? '1' : '0')
    } catch {
      // Ignore storage quota/privacy mode errors
    }
  }, [collapsed])

  useEffect(() => {
    if (typeof window === 'undefined') return
    const mediaQuery =
      typeof window.matchMedia === 'function' ? window.matchMedia('(min-width: 768px)') : null
    const syncViewport = () => {
      const nextDesktop = mediaQuery ? mediaQuery.matches : window.innerWidth >= 768
      setIsDesktop(nextDesktop)
      if (nextDesktop) setMobileOpen(false)
    }
    syncViewport()
    mediaQuery?.addEventListener('change', syncViewport)
    window.addEventListener('resize', syncViewport)
    return () => {
      mediaQuery?.removeEventListener('change', syncViewport)
      window.removeEventListener('resize', syncViewport)
    }
  }, [])

  const currentPageLabel = resolveAdminPage(location.pathname).label

  const commandItems = useMemo<CommandPaletteItem[]>(
    () => [
      {
        id: 'admin-dashboard',
        label: 'Tổng quan quản trị',
        description: 'Xem tình trạng hệ thống, chỉ số người dùng và mục cần xử lý',
        group: 'Giám sát & Tài khoản',
        to: ROUTE_PATHS.admin.dashboard,
        icon: LayoutDashboard,
        keywords: ['tong quan', 'dashboard', 'admin', 'quan tri', 'he thong'],
      },
      {
        id: 'admin-ai-calibration',
        label: 'Hiệu chuẩn điểm AI',
        description: 'Đối chiếu độ đồng thuận QWK, MAE và sai lệch giữa AI với giảng viên',
        group: 'Giám sát & Tài khoản',
        to: ROUTE_PATHS.admin.aiCalibration,
        icon: Activity,
        keywords: ['hieu chuan', 'ai', 'qwk', 'mae', 'calibration', 'cham diem'],
      },
      {
        id: 'admin-users',
        label: 'Quản lý người dùng',
        description: 'Tạo tài khoản, phân vai trò 6 nhóm quyền và khóa hoặc mở tài khoản',
        group: 'Giám sát & Tài khoản',
        to: ROUTE_PATHS.admin.users,
        icon: UsersRound,
        keywords: ['nguoi dung', 'users', 'tai khoan', 'vai tro', 'phan quyen', 'tao user'],
      },
      {
        id: 'admin-semesters',
        label: 'Học kỳ & Môn mở',
        description: 'Thiết lập học kỳ và danh sách môn học mở theo từng kỳ',
        group: 'Học thuật',
        to: ROUTE_PATHS.admin.semesters,
        icon: CalendarDays,
        keywords: ['hoc ky', 'semesters', 'mon mo', 'fa26'],
      },
      {
        id: 'admin-courses',
        label: 'Môn học, CTĐT & CLO',
        description: 'Quản lý danh mục môn học, gán Trưởng bộ môn và chuẩn đầu ra CLO',
        group: 'Học thuật',
        to: ROUTE_PATHS.admin.courses,
        icon: BookOpen,
        keywords: ['mon hoc', 'clo', 'courses', 'truong bo mon', 'chuong trinh'],
        badgeText:
          badges.unassignedCourses > 0 ? `${badges.unassignedCourses} chưa có TBM` : undefined,
      },
      {
        id: 'admin-configs',
        label: 'Cấu hình luyện tập',
        description: 'Chỉnh tham số luyện tập MF-01, câu hỏi phụ, thời gian chờ và Trợ giảng AI Live',
        group: 'Hệ thống & Sự cố',
        to: ROUTE_PATHS.admin.configs,
        icon: SlidersHorizontal,
        keywords: ['cau hinh', 'luyen tap', 'configs', 'follow up', 'timeout', 'live', 'tro giang'],
      },
      {
        id: 'admin-notifications',
        label: 'Thông báo hệ thống',
        description: 'Gửi thông báo diện rộng đến nhóm vai trò và theo dõi lịch sử gửi',
        group: 'Hệ thống & Sự cố',
        to: ROUTE_PATHS.admin.notifications,
        icon: Bell,
        keywords: ['thong bao', 'notifications', 'gui thong bao', 'broadcast'],
      },
      {
        id: 'admin-audit-logs',
        label: 'Nhật ký kiểm toán',
        description: 'Tra cứu hành động quản trị, thay đổi dữ liệu và lịch sử truy cập',
        group: 'Hệ thống & Sự cố',
        to: ROUTE_PATHS.admin.auditLogs,
        icon: FileText,
        keywords: ['nhat ky', 'kiem toan', 'audit logs', 'lich su thao tac'],
      },
      {
        id: 'admin-dlq',
        label: 'Bài chấm cần xử lý (DLQ)',
        description: 'Xử lý hàng đợi lỗi chấm luyện tập, thi thử và ca thi trong lớp',
        group: 'Hệ thống & Sự cố',
        to: ROUTE_PATHS.admin.dlq,
        icon: AlertTriangle,
        keywords: ['dlq', 'bai cham loi', 'su co', 'replay', 'cham lai'],
        badgeText: badges.dlq > 0 ? `${badges.dlq} chờ xử lý` : undefined,
      },
      {
        id: 'admin-profile',
        label: 'Hồ sơ & Đổi mật khẩu',
        description: 'Xem thông tin cá nhân và đổi mật khẩu tài khoản quản trị',
        group: 'Tài khoản',
        to: '/profile',
        icon: UserRound,
        keywords: ['ho so', 'tai khoan', 'doi mat khau', 'password', 'profile'],
      },
    ],
    [badges.dlq, badges.unassignedCourses],
  )

  return (
    <div className="min-h-dvh bg-[#EFF4F9] text-[#0F2854]">
      <a
        href="#admin-main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[60] focus:rounded-lg focus:bg-[#0F2854] focus:px-4 focus:py-2.5 focus:text-sm font-medium focus:text-white focus:shadow-lg"
      >
        Chuyển đến nội dung chính
      </a>

      <AdminSidebar
        collapsed={collapsed}
        mobileOpen={mobileOpen}
        isDesktop={isDesktop}
        badges={badges}
        onCollapse={() => setCollapsed((value) => !value)}
        onMobileClose={() => setMobileOpen(false)}
      />

      <div
        data-layout-content
        className={cn(
          'min-h-dvh w-full min-w-0 motion-reduce:transition-none',
          isDesktop
            ? cn(
                'md:transition-[padding] md:duration-200 md:ease-[cubic-bezier(0.22,1,0.36,1)]',
                collapsed ? 'md:pl-20' : 'md:pl-64',
              )
            : 'pl-0',
        )}
      >
        <AdminNavbar
          onOpenSidebar={() => setMobileOpen(true)}
          onOpenPalette={() => setPaletteOpen(true)}
        />
        <main
          id="admin-main-content"
          tabIndex={-1}
          className="px-4 py-5 focus:outline-none sm:px-6 xl:px-7"
        >
          <div key={location.pathname} className="mx-auto w-full max-w-[1380px]">
            <DialogScope name={currentPageLabel}>{children ?? <Outlet />}</DialogScope>
          </div>
        </main>
      </div>
      <PortalCommandPalette
        open={paletteOpen}
        onOpenChange={setPaletteOpen}
        portalTitle="Cổng Quản trị"
        items={commandItems}
      />
    </div>
  )
}
