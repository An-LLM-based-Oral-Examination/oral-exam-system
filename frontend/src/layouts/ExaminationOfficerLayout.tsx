import { PortalHeader, PortalSidebar, PortalSidebarBrand, PortalSidebarFooter } from '@/components/layout/PortalChrome'
import { DialogScope } from '@/design/DialogContext'
import { StudentNotificationDrawer } from '@/components/student/StudentNotificationDrawer'
import { toast } from '@/components/common/toastStore'
import { useStudentNotifications } from '@/hooks/useStudentNotifications'
import { useEffect, useState, type ReactNode } from 'react'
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
      { label: 'Tổng quan', path: '/examination-officer/dashboard', icon: LayoutDashboard, end: true },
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

function OfficerNavbar({ onOpenSidebar }: { onOpenSidebar: () => void }) {
  const { user, logout } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const [isNotificationOpen, setIsNotificationOpen] = useState(false)
  const hasNotifications = Boolean(user)
  const notifications = useStudentNotifications(
    hasNotifications && isNotificationOpen,
    hasNotifications,
    user?.id ?? null,
  )
  const page = resolveOfficerPage(location.pathname)
  const Icon = page.icon
  const initials = (user?.fullName ?? 'Khảo thí')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(-2)
    .map((word) => word.charAt(0).toLocaleUpperCase('vi-VN'))
    .join('')

  const handleLogout = () => {
    void logout().finally(() => navigate('/login', { replace: true }))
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

  return (
    <PortalHeader
      overlays={
        hasNotifications && (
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
        )
      }
    >
        <div className="flex min-w-0 flex-1 items-center gap-2 sm:gap-3">
          <button
            type="button"
            onClick={onOpenSidebar}
            className="flex size-11 shrink-0 items-center justify-center rounded-xl border border-[#1C4D8D] bg-[#BDE8F5] text-[#0F2854] transition-colors duration-150 hover:bg-[#4988C4]/20 focus-visible:outline-2 focus-visible:outline-[#1C4D8D] motion-reduce:transition-none md:hidden"
            aria-label="Mở menu Khảo thí"
          >
            <Menu className="size-5" aria-hidden="true" />
          </button>
          <span className="hidden size-10 shrink-0 items-center justify-center rounded-xl bg-[linear-gradient(145deg,#2560AB_0%,#163E74_100%)] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.28),0_4px_12px_-2px_rgba(28,77,141,0.34)] sm:flex">
            <Icon className="size-[18px]" aria-hidden="true" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="hidden truncate text-xs font-medium text-[#526D8F] sm:block">
              Cổng Khảo thí
            </p>
            <h1 className="truncate text-sm leading-tight font-semibold tracking-[-0.015em] text-[#0F2854] sm:text-[17px]">
              {page.label}
            </h1>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          {hasNotifications && (
            <button
              type="button"
              onClick={() => setIsNotificationOpen(true)}
              className="relative flex size-10 shrink-0 items-center justify-center rounded-xl border border-[#4988C4]/28 bg-[#F6FAFE] text-[#1C4D8D] shadow-[inset_0_1px_0_rgba(255,255,255,0.85)] transition duration-180 hover:border-[#1C4D8D] hover:bg-white hover:shadow-[0_2px_8px_rgba(28,77,141,0.10)] focus-visible:outline-2 focus-visible:outline-[#1C4D8D] motion-reduce:transition-none"
              aria-label="Thông báo"
              aria-expanded={isNotificationOpen}
              aria-controls="officer-notification-drawer"
            >
              <Bell className="size-[17px]" />
              {notifications.unreadCount > 0 ? (
                <span className="absolute -top-1 -right-1 flex min-h-4 min-w-4 items-center justify-center rounded-full bg-[#B8344B] px-1 text-[9px] leading-none font-semibold text-white tabular-nums ring-2 ring-white">
                  {notifications.unreadCount > 99 ? '99+' : notifications.unreadCount}
                </span>
              ) : null}
            </button>
          )}
          <Link
            to="/profile"
            aria-label="Hồ sơ & Đổi mật khẩu"
            title="Hồ sơ & Đổi mật khẩu"
            className="flex size-10 shrink-0 items-center justify-center gap-2 rounded-full border border-[#4988C4]/28 bg-[#F6FAFE] p-0.5 text-left shadow-[inset_0_1px_0_rgba(255,255,255,0.85)] transition duration-180 hover:border-[#1C4D8D] hover:bg-white focus-visible:outline-2 focus-visible:outline-[#1C4D8D] motion-reduce:transition-none sm:size-auto sm:min-h-10 sm:py-1 sm:pr-1 sm:pl-3"
          >
            <div className="hidden text-right sm:block">
              <p className="max-w-[180px] truncate text-xs font-semibold text-[#0F2854]">
                {user?.fullName ?? 'Cán bộ Khảo thí'}
              </p>
              <p className="max-w-[180px] truncate text-[11px] font-medium text-[#526D8F]">
                {user?.email || 'Cán bộ Khảo thí'}
              </p>
            </div>
            <div className="flex size-8 shrink-0 items-center justify-center rounded-full bg-[linear-gradient(145deg,#1A4885_0%,#0F2854_100%)] text-xs font-semibold text-white">
              {initials || 'KT'}
            </div>
          </Link>
          <button
            type="button"
            onClick={handleLogout}
            className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-rose-500/30 bg-[#FFF5F6] text-[#B8344B] transition duration-180 hover:border-rose-500/55 hover:bg-[#FDECEF] focus-visible:outline-2 focus-visible:outline-rose-600 motion-reduce:transition-none"
            aria-label="Đăng xuất"
          >
            <LogOut className="size-4" aria-hidden="true" />
          </button>
        </div>
    </PortalHeader>
  )
}

function OfficerSidebar({
  collapsed,
  mobileOpen,
  onCollapse,
  onMobileClose,
}: {
  collapsed: boolean
  mobileOpen: boolean
  onCollapse: () => void
  onMobileClose: () => void
}) {
  const { hasRole } = useAuth()
  const [isDesktop, setIsDesktop] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(min-width: 768px)').matches
      : true,
  )

  useEffect(() => {
    if (typeof window === 'undefined') return
    const mediaQuery =
      typeof window.matchMedia === 'function' ? window.matchMedia('(min-width: 768px)') : null
    const syncMatches = () => setIsDesktop(mediaQuery ? mediaQuery.matches : window.innerWidth >= 768)
    syncMatches()
    mediaQuery?.addEventListener('change', syncMatches)
    window.addEventListener('resize', syncMatches)
    return () => {
      mediaQuery?.removeEventListener('change', syncMatches)
      window.removeEventListener('resize', syncMatches)
    }
  }, [])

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
          'border-[#4988C4]/35 bg-[linear-gradient(180deg,#DCF3FA_0%,#D2EDF6_100%)] shadow-[4px_0_20px_-8px_rgba(15,40,84,0.07)]',
          collapsed ? 'md:w-20' : 'md:w-[232px] xl:w-[248px]',
          mobileOpen ? 'translate-x-0 transition-transform duration-200 ease-out' : '-translate-x-full',
        )}
      >
        <PortalSidebarBrand>
          <div className="flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-[#4988C4]/35 bg-white p-0.5 shadow-[0_2px_8px_rgba(15,40,84,0.08)]">
            <img
              src={universityTechLogo}
              alt="Logo Trường Đại học"
              className="size-full object-contain"
              draggable={false}
            />
          </div>
          <div className={cn('min-w-0', collapsed && 'md:hidden')}>
            <p className="text-xs font-medium text-[#1C4D8D]">
              Cổng Khảo thí
            </p>
            <p className="mt-0.5 truncate text-[15px] font-semibold tracking-[-0.015em] text-[#0F2854]">
              OralExam AI
            </p>
          </div>
          <button
            type="button"
            onClick={onMobileClose}
            className="ml-auto flex size-11 shrink-0 items-center justify-center rounded-xl text-[#1C4D8D] transition-colors duration-150 hover:bg-white/50 hover:text-[#0F2854] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D] motion-reduce:transition-none md:hidden"
            aria-label="Đóng menu"
          >
            <X className="size-5" aria-hidden="true" />
          </button>
        </PortalSidebarBrand>
        <div className="flex-1 overflow-y-auto overscroll-contain px-3 py-4">
          <nav className="space-y-5" aria-label="Các phân hệ Khảo thí">
            {hasRole(['ExaminationOfficer'])
              ? navigationGroups.map((group, groupIndex) => (
                  <div key={group.id} className="space-y-1">
                    {groupIndex > 0 ? (
                      <div
                        aria-hidden="true"
                        className={cn(
                          'hidden border-t border-[#4988C4]/30',
                          collapsed && 'md:my-2 md:block',
                        )}
                      />
                    ) : null}
                    <p
                      className={cn(
                        'px-3 pb-1 text-xs font-medium text-[#526D8F]',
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
                        title={collapsed ? label : undefined}
                        className={({ isActive }) =>
                          cn(
                            'group relative flex min-h-11 items-center gap-3 overflow-hidden rounded-xl border px-3 text-[13.5px] font-medium transition duration-180 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D] motion-reduce:transition-none',
                            isActive
                              ? 'border-[#0F2854]/15 bg-[linear-gradient(180deg,#235CA4_0%,#1A4885_100%)] font-semibold text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.22),0_4px_12px_-2px_rgba(28,77,141,0.34)]'
                              : 'border-transparent bg-transparent text-[#0F2854] hover:border-[#4988C4]/22 hover:bg-white/55 hover:text-[#0F2854]',
                            collapsed && 'md:justify-center md:px-0',
                          )
                        }
                      >
                        {({ isActive }) => (
                          <>
                            <Icon
                              className={cn(
                                'size-[17px] shrink-0',
                                isActive ? 'text-white' : 'text-[#223E66]',
                              )}
                              strokeWidth={isActive ? 2 : 1.75}
                              aria-hidden="true"
                            />
                            <span className={cn('min-w-0 flex-1 truncate', collapsed && 'md:hidden')}>
                              {label}
                            </span>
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
              'hidden min-h-10 w-full items-center justify-center gap-2 rounded-xl border border-[#4988C4]/35 bg-white/45 text-xs font-medium text-[#0F2854] transition duration-180 hover:border-[#1C4D8D]/50 hover:bg-white/75 focus-visible:outline-2 focus-visible:outline-[#1C4D8D] motion-reduce:transition-none md:flex',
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
  const [collapsed, setCollapsed] = useState(false)
  const [mobileOpen, setMobileOpen] = useState(false)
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

  return (
    <div className="min-h-dvh bg-[radial-gradient(960px_440px_at_88%_-8%,rgba(189,232,245,0.40)_0%,rgba(238,244,250,0)_68%),#EEF4FA] text-[#0F2854]">
      <a
        href="#examination-officer-main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[60] focus:rounded-xl focus:bg-[#0F2854] focus:px-4 focus:py-2.5 focus:text-sm focus:font-semibold focus:text-white focus:shadow-lg"
      >
        Chuyển đến nội dung chính
      </a>

      <OfficerSidebar
        collapsed={collapsed}
        mobileOpen={mobileOpen}
        onCollapse={() => setCollapsed((value) => !value)}
        onMobileClose={() => setMobileOpen(false)}
      />
      <div
        data-layout-content
        className={cn(
          'min-h-dvh w-full min-w-0 motion-reduce:transition-none',
          isDesktop
            ? cn(
                'md:transition-[padding] md:duration-300 md:ease-out',
                collapsed ? 'md:pl-20' : 'md:pl-[232px] xl:pl-[248px]',
              )
            : 'pl-0',
        )}
      >
        <OfficerNavbar onOpenSidebar={() => setMobileOpen(true)} />
        <main
          id="examination-officer-main-content"
          tabIndex={-1}
          className="px-4 pt-3 pb-5 focus:outline-none sm:px-6 xl:px-8"
        >
          <div className="mx-auto w-full max-w-[1380px]"><DialogScope name={currentPageLabel}>{children ?? <Outlet />}</DialogScope></div>
        </main>
      </div>
    </div>
  )
}
