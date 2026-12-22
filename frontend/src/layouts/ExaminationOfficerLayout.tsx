import {
  PortalHeader,
  PortalSidebar,
  PortalSidebarBrand,
  PortalSidebarFooter,
} from '@/components/layout/PortalChrome'
import { ConfirmDialog } from '@/design/ConfirmDialog'
import { DialogScope } from '@/design/DialogContext'
import { StudentNotificationDrawer } from '@/components/student/StudentNotificationDrawer'
import { toast } from '@/components/common/toastStore'
import { useStudentNotifications } from '@/hooks/useStudentNotifications'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import {
  AlertTriangle,
  Bell,
  CalendarDays,
  ChevronLeft,
  ClipboardCheck,
  FileBarChart2,
  LayoutDashboard,
  LogOut,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  ScanSearch,
  UserRound,
  X,
  type LucideIcon,
} from 'lucide-react'
import universityTechLogo from '@/assets/university-tech-logo.png'
import { useAuth } from '@/hooks/useAuth'
import { lockBodyScroll, resetBodyScrollLock } from '@/design/bodyScrollLock'
import { cn } from '@/lib/utils'
import { resolveNotificationRoute } from '@/utils/notificationDeepLink'
import { IncidentCount, useOfficerInbox } from '@/hooks/useIncidentCenter'
import {
  CommandPaletteTrigger,
  PortalCommandPalette,
  type CommandPaletteItem,
} from '@/components/examination-officer/PortalCommandPalette'
import {
  useOfficerSidebarBadges,
  type OfficerSidebarBadges,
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

interface OfficerNavItem {
  label: string
  path: string
  icon: LucideIcon
  end?: boolean
}

interface OfficerNavGroup {
  id: string
  label: string
  items: OfficerNavItem[]
}

const navigationGroups: OfficerNavGroup[] = [
  {
    id: 'operations',
    label: 'Điều hành',
    items: [
      {
        label: 'Tổng quan',
        path: '/examination-officer/dashboard',
        icon: LayoutDashboard,
        end: true,
      },
    ],
  },
  {
    id: 'exam-delivery',
    label: 'Tổ chức & Coi thi',
    items: [
      { label: 'Kỳ thi chính thức', path: '/examination-officer/exams', icon: CalendarDays },
      { label: 'Giám sát phòng thi', path: '/examination-officer/monitor', icon: ScanSearch },
      { label: 'Công bố điểm', path: '/examination-officer/grades', icon: FileBarChart2 },
    ],
  },
  {
    id: 'post-exam',
    label: 'Hậu kỳ & Sự cố',
    items: [
      { label: 'Phúc khảo', path: '/examination-officer/appeals', icon: ClipboardCheck },
      { label: 'Bài chấm cần xử lý', path: '/examination-officer/dlq', icon: AlertTriangle },
    ],
  },
  {
    id: 'account',
    label: 'Tài khoản',
    items: [{ label: 'Hồ sơ & Đổi mật khẩu', path: '/profile', icon: UserRound, end: true }],
  },
]

const DEFAULT_OFFICER_PAGE: { prefix: string; label: string; icon: LucideIcon } = {
  prefix: '/examination-officer',
  label: 'Cổng Khảo thí',
  icon: LayoutDashboard,
}

const pageLabels: Array<{ prefix: string; label: string; icon: LucideIcon }> = [
  { prefix: '/examination-officer/dashboard', label: 'Tổng quan Khảo thí', icon: LayoutDashboard },
  { prefix: '/examination-officer/exams', label: 'Kỳ thi chính thức', icon: CalendarDays },
  { prefix: '/examination-officer/shifts/', label: 'Nhập danh sách thí sinh', icon: CalendarDays },
  { prefix: '/examination-officer/monitor', label: 'Giám sát phòng thi', icon: ScanSearch },
  { prefix: '/examination-officer/grades', label: 'Công bố điểm', icon: FileBarChart2 },
  { prefix: '/examination-officer/appeals', label: 'Phúc khảo', icon: ClipboardCheck },
  { prefix: '/examination-officer/dlq', label: 'Bài chấm cần xử lý', icon: AlertTriangle },
  { prefix: '/profile', label: 'Hồ sơ & Đổi mật khẩu', icon: UserRound },
]

function resolveOfficerPage(pathname: string) {
  return pageLabels.find((item) => pathname.startsWith(item.prefix)) ?? DEFAULT_OFFICER_PAGE
}

function OfficerNavbar({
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
  const page = resolveOfficerPage(location.pathname)
  const initials = (user?.fullName ?? 'Khảo thí')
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
    const route = resolveNotificationRoute(notification, 'ExaminationOfficer')
    if (route) navigate(route)
  }

  const PageIcon = page.icon

  return (
    <PortalHeader
      alignWithContent
      overlays={
        <>
          {hasNotifications && (
            <div id="officer-notification-drawer">
              <StudentNotificationDrawer
                open={isNotificationOpen}
                onClose={() => setIsNotificationOpen(false)}
                notifications={notifications.items}
                unreadCount={notifications.unreadCount}
                isLoading={notifications.isLoading}
                isLoadingMore={notifications.isLoadingMore}
                error={notifications.error}
                hasMore={notifications.hasMore}
                portalLabel="Cổng Khảo thí"
                hasTargetRoute={(notification) =>
                  resolveNotificationRoute(notification, 'ExaminationOfficer') !== null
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
          aria-label="Mở menu Khảo thí"
        >
          <Menu className="size-5" aria-hidden="true" />
        </button>
        <div key={page.label} className="flex min-w-0 flex-1 items-center gap-3">
          <span className="hidden size-10 shrink-0 items-center justify-center rounded-xl bg-[#1C4D8D] text-white shadow-[0_6px_14px_rgba(28,77,141,0.22)] sm:flex">
            <PageIcon className="size-5" strokeWidth={1.9} aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <p className="hidden text-xs font-bold tracking-[0.08em] text-[#1C4D8D] uppercase sm:block">
              Cổng Khảo thí
            </p>
            <h1 className="truncate text-sm font-bold tracking-[-0.02em] text-[#0F2854] sm:text-lg">
              {page.label}
            </h1>
          </div>
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
        <CommandPaletteTrigger onClick={onOpenPalette} label="Tìm nhanh phân hệ Khảo thí" />
        {hasNotifications && (
          <button
            type="button"
            onClick={() => setIsNotificationOpen(true)}
            className="relative flex size-11 shrink-0 items-center justify-center rounded-xl border border-[#9EB7D2] bg-white text-[#1C4D8D] transition-colors duration-150 hover:border-[#1C4D8D] hover:bg-[#E7F3FB] focus-visible:outline-2 focus-visible:outline-[#1C4D8D] motion-reduce:transition-none"
            aria-label="Thông báo"
            aria-expanded={isNotificationOpen}
            aria-controls="officer-notification-drawer"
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
          title={`${user?.fullName ?? 'Cán bộ Khảo thí'} (${user?.email || 'Cán bộ Khảo thí'})`}
          className="flex size-11 shrink-0 items-center justify-center gap-2.5 rounded-full border border-[#9EB7D2] bg-white p-0.5 text-left transition-colors duration-150 hover:border-[#1C4D8D] hover:bg-[#E7F3FB] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D] motion-reduce:transition-none sm:size-auto sm:min-h-11 sm:py-1 sm:pr-1 sm:pl-3"
        >
          <div className="hidden text-right sm:block">
            <p className="max-w-[168px] truncate text-xs font-bold text-[#0F2854]">
              {user?.fullName ?? 'Cán bộ Khảo thí'}
            </p>
            <p className="max-w-[168px] truncate text-xs font-medium text-[#1C4D8D]">
              {user?.email || 'Cán bộ Khảo thí'}
            </p>
          </div>
          <div className="flex size-9 shrink-0 items-center justify-center rounded-full bg-[#1C4D8D] text-xs font-bold text-white">
            {initials || 'KT'}
          </div>
        </Link>
        <button
          type="button"
          onClick={() => setIsLogoutConfirmOpen(true)}
          className="flex size-11 shrink-0 items-center justify-center rounded-xl border border-rose-500/75 bg-[#FDECEC] text-[#9F1239] transition-[border-color,background-color,color,transform] duration-150 hover:border-rose-700 hover:bg-[#F8D5D8] focus-visible:outline-2 focus-visible:outline-rose-600 active:scale-[0.96] motion-reduce:transform-none motion-reduce:transition-none"
          aria-label="Đăng xuất"
          title="Đăng xuất"
        >
          <LogOut className="size-4" strokeWidth={1.9} aria-hidden="true" />
        </button>
      </div>
    </PortalHeader>
  )
}

function renderOfficerNavBadge(
  path: string,
  badges: OfficerSidebarBadges,
  isActive: boolean,
  collapsed: boolean,
) {
  if (path === '/examination-officer/exams' && badges.exams > 0) {
    return (
      <span
        className={cn(
          'ml-auto inline-flex min-w-5 items-center justify-center rounded-full px-1.5 py-0.5 text-[11px] leading-none font-bold tabular-nums',
          isActive
            ? 'bg-white/22 text-white'
            : 'border border-[#4988C4] bg-white/90 text-[#1C4D8D]',
          collapsed && 'md:hidden',
        )}
      >
        {badges.exams > 99 ? '99+' : badges.exams}
      </span>
    )
  }

  if (path === '/examination-officer/monitor' && badges.monitor > 0) {
    return (
      <span
        title="Yêu cầu chờ xử lý"
        aria-label={badges.monitor + ' yêu cầu chờ xử lý'}
        className={cn(
          'ml-auto rounded-full bg-rose-700 px-2 py-0.5 text-xs font-bold text-white',
          collapsed && 'md:absolute md:top-0 md:right-0',
        )}
      >
        {badges.monitor > 99 ? '99+' : badges.monitor}
      </span>
    )
  }
  if (path === '/examination-officer/monitor' && badges.hasLiveShifts) {
    return (
      <>
        <span
          className={cn(
            'ml-auto inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] leading-none font-bold tabular-nums',
            isActive
              ? 'bg-white/22 text-white'
              : 'border border-emerald-500/70 bg-emerald-50 text-emerald-800',
            collapsed && 'md:hidden',
          )}
        >
          <span
            aria-hidden="true"
            className={cn(
              'size-2 shrink-0 rounded-full',
              isActive
                ? badges.hasLiveShifts
                  ? 'eo-live-ring bg-emerald-300 text-emerald-300'
                  : 'bg-emerald-300'
                : badges.hasLiveShifts
                  ? 'eo-live-ring bg-emerald-600 text-emerald-600'
                  : 'bg-emerald-600',
            )}
          />
          LIVE
        </span>
        {collapsed && badges.hasLiveShifts ? (
          <span
            aria-hidden="true"
            className="eo-live-ring hidden size-2 rounded-full bg-emerald-500 text-emerald-500 ring-2 ring-[#D7F1F8] md:absolute md:top-2 md:right-2 md:block"
          />
        ) : null}
      </>
    )
  }

  if (path === '/examination-officer/grades' && badges.grades > 0) {
    return (
      <span
        className={cn(
          'ml-auto inline-flex min-w-5 items-center justify-center rounded-full px-1.5 py-0.5 text-[11px] leading-none font-bold tabular-nums',
          isActive
            ? 'bg-white/22 text-white'
            : 'border border-[#4988C4] bg-white/90 text-[#1C4D8D]',
          collapsed && 'md:hidden',
        )}
      >
        {badges.grades > 99 ? '99+' : badges.grades}
      </span>
    )
  }

  if (path === '/examination-officer/appeals' && badges.appeals > 0) {
    return (
      <span
        className={cn(
          'ml-auto inline-flex min-w-5 items-center justify-center rounded-full px-1.5 py-0.5 text-[11px] leading-none font-bold tabular-nums',
          isActive
            ? 'bg-white/22 text-white'
            : 'border border-amber-500/80 bg-amber-50 text-amber-800',
          collapsed && 'md:hidden',
        )}
      >
        {badges.appeals > 99 ? '99+' : badges.appeals}
      </span>
    )
  }

  if (path === '/examination-officer/dlq' && badges.dlq > 0) {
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

function OfficerSidebar({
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
  badges: OfficerSidebarBadges
  onCollapse: () => void
  onMobileClose: () => void
}) {
  const { hasRole } = useAuth()
  const location = useLocation()
  const navRef = useRef<HTMLElement | null>(null)
  const isOfficer = hasRole(['ExaminationOfficer'])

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
  const activeNavKey = `${location.pathname}|${collapsed ? '1' : '0'}|${badges.exams}-${badges.monitor}-${badges.grades}-${badges.appeals}-${badges.dlq}`
  const { activePillRef, hoverPillRef, handleItemPointerEnter, handleContainerPointerLeave } =
    useGlidingPill({
      containerRef: navRef,
      activeKey: activeNavKey,
      activeSelector: 'a[aria-current="page"]',
      disabled: !isOfficer || isSidebarHidden,
      activeDurationMs: 280,
      hoverDurationMs: 200,
    })

  return (
    <>
      <button
        type="button"
        aria-label="Đóng menu Khảo thí"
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
        aria-label="Điều hướng Cán bộ Khảo thí"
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
            <p className="text-[11px] font-bold tracking-[0.06em] text-[#1C4D8D] uppercase">
              Cổng Khảo thí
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
            aria-label="Các phân hệ Khảo thí"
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
            {isOfficer
              ? navigationGroups.map((group, groupIndex) => (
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
                        'px-2.5 pb-1 text-[11px] font-bold tracking-[0.06em] text-[#1C4D8D] uppercase',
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
                            <span
                              className={cn('min-w-0 flex-1 truncate', collapsed && 'md:hidden')}
                            >
                              {label}
                            </span>
                            {renderOfficerNavBadge(path, badges, isActive, collapsed)}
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

export function ExaminationOfficerLayout({ children }: { children?: ReactNode }) {
  const location = useLocation()
  const { hasRole } = useAuth()
  const isOfficer = typeof hasRole === 'function' ? hasRole(['ExaminationOfficer']) : false
  const [collapsed, setCollapsed] = useState<boolean>(readSidebarCollapsedPreference)
  const [mobileOpen, setMobileOpen] = useState(false)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const badges = useOfficerSidebarBadges(isOfficer, location.pathname)
  const { count, notice } = useOfficerInbox(isOfficer)
  const openInbox = useNavigate()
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

  const currentPageLabel = resolveOfficerPage(location.pathname).label
  const viewTransitionKey = location.pathname.startsWith('/examination-officer/appeals')
    ? '/examination-officer/appeals'
    : location.pathname

  const commandItems = useMemo<CommandPaletteItem[]>(
    () => [
      {
        id: 'eo-dashboard',
        label: 'Tổng quan Khảo thí',
        description: 'Theo dõi KPI đợt thi, ca thi hôm nay và đầu việc cần xử lý',
        group: 'Điều hành',
        to: '/examination-officer/dashboard',
        icon: LayoutDashboard,
        keywords: ['tong quan', 'dashboard', 'trang chu', 'khao thi', 'kpi'],
      },
      {
        id: 'eo-exams',
        label: 'Kỳ thi chính thức',
        description: 'Tạo đợt thi, nhập DSSV, xếp ca phòng, yêu cầu bộ đề và phát vé',
        group: 'Tổ chức & Coi thi',
        to: '/examination-officer/exams',
        icon: CalendarDays,
        keywords: ['ky thi', 'dot thi', 'xep ca', 'dssv', 'bo de', 'phan bo', 'official exam'],
        badgeText: badges.exams > 0 ? `${badges.exams} đợt` : undefined,
      },
      {
        id: 'eo-monitor',
        label: 'Giám sát phòng thi',
        description: 'Theo dõi ca thi đang diễn ra, trạng thái máy Kiosk và vi phạm',
        group: 'Tổ chức & Coi thi',
        to: '/examination-officer/monitor',
        icon: ScanSearch,
        keywords: ['giam sat', 'phong thi', 'monitor', 'live', 'kiosk', 'vi pham'],
        badgeText: badges.monitor > 0 ? `${badges.monitor} ca` : undefined,
      },
      {
        id: 'eo-grades',
        label: 'Công bố điểm',
        description: 'Rà soát bảng điểm sau hậu kiểm, công bố điểm và xuất Excel/PDF',
        group: 'Tổ chức & Coi thi',
        to: '/examination-officer/grades',
        icon: FileBarChart2,
        keywords: ['cong bo diem', 'bang diem', 'xuat excel', 'pdf', 'grades'],
        badgeText: badges.grades > 0 ? `${badges.grades} chờ công bố` : undefined,
      },
      {
        id: 'eo-appeals',
        label: 'Quản lý phúc khảo',
        description: 'Phân công giảng viên chấm lại và theo dõi tiến độ phúc khảo',
        group: 'Hậu kỳ & Sự cố',
        to: '/examination-officer/appeals',
        icon: ClipboardCheck,
        keywords: ['phuc khao', 'appeals', 'cham lai', 'phan cong giang vien'],
        badgeText: badges.appeals > 0 ? `${badges.appeals} chờ xử lý` : undefined,
      },
      {
        id: 'eo-dlq',
        label: 'Bài chấm cần xử lý (DLQ)',
        description: 'Xem bài thi gặp lỗi chấm AI và kích hoạt chấm lại an toàn',
        group: 'Hậu kỳ & Sự cố',
        to: '/examination-officer/dlq',
        icon: AlertTriangle,
        keywords: ['dlq', 'bai cham loi', 'su co', 'chay lai', 'cham lai ai'],
        badgeText: badges.dlq > 0 ? `${badges.dlq} bài lỗi` : undefined,
      },
      {
        id: 'eo-profile',
        label: 'Hồ sơ & Đổi mật khẩu',
        description: 'Xem thông tin tài khoản và cập nhật mật khẩu đăng nhập',
        group: 'Tài khoản',
        to: '/profile',
        icon: UserRound,
        keywords: ['ho so', 'tai khoan', 'doi mat khau', 'password', 'profile'],
      },
    ],
    [badges.appeals, badges.dlq, badges.exams, badges.grades, badges.monitor],
  )

  return (
    <div className="min-h-dvh bg-[#EFF4F9] text-[#0F2854]">
      <a
        href="#examination-officer-main-content"
        className="sr-only font-medium focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[60] focus:rounded-lg focus:bg-[#0F2854] focus:px-4 focus:py-2.5 focus:text-sm focus:text-white focus:shadow-lg"
      >
        Chuyển đến nội dung chính
      </a>

      {notice && (
        <div
          role="status"
          className="fixed top-20 right-5 z-[60] max-w-sm rounded-xl border border-amber-300 bg-white p-4 text-sm shadow-lg"
        >
          <strong>Yêu cầu xử lý mới</strong>
          <p>{notice.text}</p>
          <button
            type="button"
            className="mt-2 font-semibold text-blue-800 underline"
            onClick={() => openInbox(notice.to)}
          >
            Xem yêu cầu
          </button>
        </div>
      )}
      <OfficerSidebar
        collapsed={collapsed}
        mobileOpen={mobileOpen}
        isDesktop={isDesktop}
        badges={{ ...badges, monitor: count }}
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
        <OfficerNavbar
          onOpenSidebar={() => setMobileOpen(true)}
          onOpenPalette={() => setPaletteOpen(true)}
        />
        <main
          id="examination-officer-main-content"
          tabIndex={-1}
          className="px-4 py-5 focus:outline-none sm:px-6 xl:px-7"
        >
          <div key={viewTransitionKey} className="mx-auto w-full max-w-[1380px]">
            <IncidentCount.Provider value={count}>
              <DialogScope name={currentPageLabel}>{children ?? <Outlet />}</DialogScope>
            </IncidentCount.Provider>
          </div>
        </main>
      </div>
      <PortalCommandPalette
        open={paletteOpen}
        onOpenChange={setPaletteOpen}
        portalTitle="Cổng Khảo thí"
        items={commandItems}
      />
    </div>
  )
}
